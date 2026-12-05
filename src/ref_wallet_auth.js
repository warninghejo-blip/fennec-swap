import { verifyBip322Signature } from './bip322_verify.js';

// 2026-07-30 live incident: 120s was too tight for a real wallet-signing flow
// (connect -> popup -> read -> sign) and a slow sign routinely expired the
// challenge, surfacing as a misclassified "service unavailable". The
// challenge is single-use and nonce-protected (readVerifiedChallenge binds
// address/origin/purpose/request_id/intent and is consumed atomically), so a
// modest TTL increase carries no replay risk. Raised to 5 minutes.
export const REF_AUTH_CHALLENGE_TTL_MS = 5 * 60_000;
export const REF_AUTH_SESSION_TTL_MS = 15 * 60_000;
export const REF_AUTH_SCOPES = Object.freeze([
    'referral:read',
    'referral:alias',
    'referral:mint_intent',
    'referral:withdraw'
]);
const SESSION_PURPOSE = 'session_v1';
const WITHDRAW_PURPOSE = 'withdraw_v1';

const enc = new TextEncoder();
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const randomToken = () => {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
};
const safeEq = (a, b) => {
    const aa = enc.encode(String(a || ''));
    const bb = enc.encode(String(b || ''));
    if (aa.length !== bb.length) return false;
    let diff = 0;
    for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
    return diff === 0;
};
export async function hashRefAuthToken(token) {
    return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(token || '')))));
}
export function allowedRefAuthOrigin(env, rawOrigin) {
    const origin = String(rawOrigin || '').trim().replace(/\/+$/, '');
    const configured = String(env?.REF_AUTH_ALLOWED_ORIGINS || '')
        .split(',')
        .map(v => v.trim().replace(/\/+$/, ''))
        .filter(Boolean);
    const environment = String(env?.ENVIRONMENT || '').trim().toLowerCase();
    const fallback = [
        'https://fennecfb.com',
        'https://www.fennecfb.com',
        'https://fennecbtc.xyz',
        'https://www.fennecbtc.xyz',
        ...(['dev', 'development'].includes(environment) ? ['http://localhost:3000'] : [])
    ];
    const allowed = new Set(configured.length ? configured : fallback);
    return allowed.has(origin) ? origin : null;
}
export function buildRefAuthMessage(row) {
    return [
        'Fennec Referral Authorization',
        `Domain: ${row.domain}`,
        `Origin: ${row.origin}`,
        `Address: ${row.address}`,
        `Purpose: ${row.purpose}`,
        `Scopes: ${row.scopes}`,
        `Request ID: ${row.request_id || '-'}`,
        `Intent: ${row.intent || '-'}`,
        `Challenge ID: ${row.challenge_id}`,
        `Nonce: ${row.nonce}`,
        `Issued At: ${row.issued_at}`,
        `Expires At: ${row.expires_at}`
    ].join('\n');
}
export async function ensureRefWalletAuthSchema(db) {
    await db.prepare(
        `CREATE TABLE IF NOT EXISTS ref_auth_challenges (
           challenge_id TEXT PRIMARY KEY NOT NULL,
           address TEXT NOT NULL,
           domain TEXT NOT NULL,
           origin TEXT NOT NULL,
           purpose TEXT NOT NULL,
           scopes TEXT NOT NULL,
           request_id TEXT,
           intent TEXT,
           nonce TEXT NOT NULL,
           issued_at INTEGER NOT NULL,
           expires_at INTEGER NOT NULL,
           consumed_at INTEGER
         )`
    ).run();
    await db.prepare(
        `CREATE INDEX IF NOT EXISTS idx_ref_auth_challenges_address_expiry
           ON ref_auth_challenges(address, expires_at)`
    ).run();
    await db.prepare(
        `CREATE TABLE IF NOT EXISTS ref_auth_sessions (
           token_hash TEXT PRIMARY KEY NOT NULL,
           address TEXT NOT NULL,
           scopes TEXT NOT NULL,
           issued_at INTEGER NOT NULL,
           expires_at INTEGER NOT NULL,
           revoked_at INTEGER,
           last_seen_at INTEGER NOT NULL
         )`
    ).run();
    await db.prepare(
        `CREATE INDEX IF NOT EXISTS idx_ref_auth_sessions_address_expiry
           ON ref_auth_sessions(address, expires_at)`
    ).run();
}

const REF_AUTH_SCHEMA_OBJECTS = Object.freeze([
    ['table', 'ref_auth_challenges'],
    ['index', 'idx_ref_auth_challenges_address_expiry'],
    ['table', 'ref_auth_sessions'],
    ['index', 'idx_ref_auth_sessions_address_expiry']
]);

export async function assertRefWalletAuthSchemaReady(db) {
    if (!db) throw new Error('ref auth schema unavailable: no database');
    for (const [type, name] of REF_AUTH_SCHEMA_OBJECTS) {
        const row = await db.prepare('SELECT name FROM sqlite_master WHERE type=? AND name=?')
            .bind(type, name).first();
        if (!row) throw new Error(`ref auth schema unavailable: missing ${type} ${name}`);
    }
    return true;
}
export async function createRefAuthChallenge(db, env, {
    address,
    origin,
    purpose = SESSION_PURPOSE,
    scopes = REF_AUTH_SCOPES,
    requestId = null,
    intent = null
}) {
    await assertRefWalletAuthSchemaReady(db);
    const acceptedOrigin = allowedRefAuthOrigin(env, origin);
    if (!acceptedOrigin) throw new Error('origin_not_allowed');
    const normalizedScopes = [...new Set(scopes)].filter(s => REF_AUTH_SCOPES.includes(s)).sort();
    if (!normalizedScopes.length) throw new Error('invalid_scopes');
    if (![SESSION_PURPOSE, WITHDRAW_PURPOSE].includes(purpose)) throw new Error('invalid_purpose');
    if (purpose === WITHDRAW_PURPOSE && (!requestId || intent !== 'full_available_v1')) {
        throw new Error('invalid_withdraw_intent');
    }
    const now = Date.now();
    const row = {
        challenge_id: crypto.randomUUID(),
        address,
        domain: 'fennecfb.com',
        origin: acceptedOrigin,
        purpose,
        scopes: normalizedScopes.join(','),
        request_id: requestId,
        intent,
        nonce: randomToken().slice(0, 32),
        issued_at: now,
        expires_at: now + REF_AUTH_CHALLENGE_TTL_MS
    };
    await db.prepare(
        `INSERT INTO ref_auth_challenges
           (challenge_id,address,domain,origin,purpose,scopes,request_id,intent,nonce,issued_at,expires_at,consumed_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)`
    ).bind(
        row.challenge_id, row.address, row.domain, row.origin, row.purpose, row.scopes,
        row.request_id, row.intent, row.nonce, row.issued_at, row.expires_at
    ).run();
    return { ...row, message: buildRefAuthMessage(row) };
}
async function readVerifiedChallenge(db, {
    challengeId,
    address,
    signature,
    purpose,
    origin,
    requestId = null,
    intent = null
}) {
    await assertRefWalletAuthSchemaReady(db);
    const row = await db.prepare('SELECT * FROM ref_auth_challenges WHERE challenge_id=?')
        .bind(challengeId).first();
    if (!row) throw new Error('challenge_not_found');
    if (row.consumed_at) throw new Error('challenge_already_used');
    if (Number(row.expires_at || 0) <= Date.now()) throw new Error('challenge_expired');
    if (!safeEq(String(row.address).toLowerCase(), String(address).toLowerCase())) throw new Error('challenge_address_mismatch');
    if (!safeEq(row.purpose, purpose)) throw new Error('challenge_purpose_mismatch');
    if (!safeEq(row.origin, String(origin || '').trim().replace(/\/+$/, ''))) throw new Error('challenge_origin_mismatch');
    if (!safeEq(row.request_id || '', requestId || '')) throw new Error('challenge_request_mismatch');
    if (!safeEq(row.intent || '', intent || '')) throw new Error('challenge_intent_mismatch');
    const ok = verifyBip322Signature({
        address: row.address,
        message: buildRefAuthMessage(row),
        signatureBase64: signature
    });
    if (!ok) throw new Error('signature_verification_failed');
    return row;
}
async function consumeChallenge(db, challengeId, now) {
    const res = await db.prepare(
        'UPDATE ref_auth_challenges SET consumed_at=? WHERE challenge_id=? AND consumed_at IS NULL AND expires_at>?'
    ).bind(now, challengeId, now).run();
    if (!res?.meta?.changes) throw new Error('challenge_already_used');
}
export async function exchangeRefAuthSession(db, { challengeId, address, signature, origin }) {
    const row = await readVerifiedChallenge(db, {
        challengeId, address, signature, purpose: SESSION_PURPOSE, origin
    });
    const now = Date.now();
    const token = randomToken();
    const tokenHash = await hashRefAuthToken(token);
    const expiresAt = now + REF_AUTH_SESSION_TTL_MS;
    const results = await db.batch([
        db.prepare(
            `INSERT INTO ref_auth_sessions
               (token_hash,address,scopes,issued_at,expires_at,revoked_at,last_seen_at)
             SELECT ?,address,scopes,?,?,NULL,?
               FROM ref_auth_challenges
              WHERE challenge_id=? AND consumed_at IS NULL AND expires_at>?`
        ).bind(tokenHash, now, expiresAt, now, challengeId, now),
        db.prepare(
            'UPDATE ref_auth_challenges SET consumed_at=? WHERE challenge_id=? AND consumed_at IS NULL AND expires_at>?'
        ).bind(now, challengeId, now)
    ]);
    if (!results?.[0]?.meta?.changes || !results?.[1]?.meta?.changes) {
        throw new Error('challenge_already_used');
    }
    return { token, address: row.address, scopes: row.scopes.split(','), issued_at: now, expires_at: expiresAt };
}
export async function requireRefAuth(db, request, address, requiredScope) {
    await assertRefWalletAuthSchemaReady(db);
    const auth = String(request?.headers?.get('Authorization') || '').trim();
    const match = /^Bearer ([a-f0-9]{64})$/i.exec(auth);
    if (!match) throw new Error('auth_required');
    const tokenHash = await hashRefAuthToken(match[1]);
    const row = await db.prepare(
        `SELECT token_hash,address,scopes,expires_at,revoked_at
           FROM ref_auth_sessions WHERE token_hash=?`
    ).bind(tokenHash).first();
    if (!row || !safeEq(row.token_hash, tokenHash)) throw new Error('invalid_session');
    if (row.revoked_at || Number(row.expires_at || 0) <= Date.now()) throw new Error('session_expired');
    if (!safeEq(String(row.address).toLowerCase(), String(address).toLowerCase())) throw new Error('session_address_mismatch');
    if (!String(row.scopes || '').split(',').includes(requiredScope)) throw new Error('session_scope_denied');
    try {
        await db.prepare('UPDATE ref_auth_sessions SET last_seen_at=? WHERE token_hash=? AND revoked_at IS NULL')
            .bind(Date.now(), tokenHash).run();
    } catch (_) {
        // Observability only: a proven valid session must not become unavailable because
        // its last-seen telemetry write transiently failed.
    }
    return row;
}
export async function verifyWithdrawStepUp(db, {
    challengeId,
    address,
    requestId,
    signature,
    origin
}) {
    const row = await readVerifiedChallenge(db, {
        challengeId,
        address,
        signature,
        purpose: WITHDRAW_PURPOSE,
        origin,
        requestId,
        intent: 'full_available_v1'
    });
    await consumeChallenge(db, challengeId, Date.now());
    return row;
}
export const REF_AUTH_PURPOSES = Object.freeze({
    session: SESSION_PURPOSE,
    withdraw: WITHDRAW_PURPOSE
});
