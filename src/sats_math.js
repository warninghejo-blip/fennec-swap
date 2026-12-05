// ============================================================================
// sats_math.js — Exact BigInt satoshi arithmetic & Proof-of-Reserves helpers
// for Fennec Swap on Fractal Bitcoin (1 FB = 100,000,000 sats).
//
// All money math uses BigInt sats — no IEEE-754 floating-point parsing ever
// touches reserve or liability totals.
// ============================================================================

export const SATS_PER_FB = 100_000_000n;
export const CURVE_LIABILITY_STATUSES = Object.freeze(['active', 'queued', 'graduating']);

function txt(v) {
    return typeof v === 'string' ? v.trim() : (v == null ? '' : String(v).trim());
}

/**
 * Convert an integer-sats database column (TEXT, number, or BigInt) into BigInt.
 * Any fractional tail is truncated, never rounded; unparseable inputs return 0n.
 */
export function satsToBI(v) {
    if (typeof v === 'bigint') return v;
    if (typeof v === 'number') return Number.isFinite(v) ? BigInt(Math.trunc(v)) : 0n;
    const s = txt(v);
    if (!s) return 0n;
    const m = /^(-?)(\d+)(?:\.\d+)?$/.exec(s);
    if (!m) return 0n;
    const n = BigInt(m[2]);
    return m[1] === '-' ? -n : n;
}

/**
 * Convert a decimal FB string (e.g. from InSwap API responses) into BigInt sats
 * without ever passing through Number/float arithmetic.
 */
export function fbStrToSats(v) {
    const s = txt(v);
    if (!s) return 0n;
    const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(s);
    if (!m || (!m[2] && !m[3])) return 0n;
    const whole = m[2] || '0';
    const frac = (m[3] || '').slice(0, 8).padEnd(8, '0');
    const n = BigInt(whole) * SATS_PER_FB + BigInt(frac || '0');
    return m[1] === '-' ? -n : n;
}

/**
 * Format BigInt sats into an exact 8-decimal FB display string.
 */
export function satsToFbString(sats) {
    const v = typeof sats === 'bigint' ? sats : satsToBI(sats);
    const neg = v < 0n;
    const abs = neg ? -v : v;
    const whole = abs / SATS_PER_FB;
    const frac = (abs % SATS_PER_FB).toString().padStart(8, '0');
    return `${neg ? '-' : ''}${whole.toString()}.${frac}`;
}

/**
 * Format a named satoshi amount as both an exact sats string and an 8-decimal FB string.
 */
export function formatMoneyPair(prefix, sats) {
    const v = typeof sats === 'bigint' ? sats : satsToBI(sats);
    return {
        [`${prefix}_sats`]: v.toString(),
        [`${prefix}_fb`]: satsToFbString(v)
    };
}

/**
 * Aggregate launchpad liabilities (active bonding-curve principal, unclaimed
 * creator fees, and pending/withdrawable user payouts) using pure BigInt math.
 */
export function aggregateLiabilities(launches = [], holdings = []) {
    let curvePrincipal = 0n;
    let creatorFeesUnclaimed = 0n;
    let pendingPayouts = 0n;

    for (const row of launches) {
        const status = txt(row?.status).toLowerCase();
        if (CURVE_LIABILITY_STATUSES.includes(status)) {
            curvePrincipal += satsToBI(row?.real_fb_collected);
        }
        const unclaimed = satsToBI(row?.creator_fees_earned) - satsToBI(row?.creator_fees_claimed);
        if (unclaimed > 0n) {
            creatorFeesUnclaimed += unclaimed;
        }
    }

    for (const row of holdings) {
        const owed = satsToBI(row?.pending_payout_fb) + satsToBI(row?.withdrawable_fb);
        if (owed > 0n) {
            pendingPayouts += owed;
        }
    }

    const totalSats = curvePrincipal + creatorFeesUnclaimed + pendingPayouts;
    return {
        totalSats,
        ...formatMoneyPair('curve_principal', curvePrincipal),
        ...formatMoneyPair('creator_fees_unclaimed', creatorFeesUnclaimed),
        ...formatMoneyPair('pending_payouts', pendingPayouts),
        ...formatMoneyPair('total', totalSats)
    };
}

/**
 * Evaluate aggregate and per-shard reserve coverage against liabilities.
 * Returns backed=true only when every shard is healthy (source_ok) and
 * aggregate custody assets >= total liabilities.
 */
export function evaluateReserveCoverage(totalLiabilitiesSats, shards = []) {
    const liab = satsToBI(totalLiabilitiesSats);
    let totalAssets = 0n;
    let partial = false;
    for (const s of shards) {
        if (!s?.source_ok) partial = true;
        totalAssets += satsToBI(s?.inswap_sfb_sats) + satsToBI(s?.onchain_fb_sats);
    }
    const surplus = totalAssets - liab;
    return {
        backed: !partial && totalAssets >= liab,
        partial,
        ...formatMoneyPair('assets', totalAssets),
        ...formatMoneyPair('liabilities', liab),
        ...formatMoneyPair('surplus', surplus)
    };
}
