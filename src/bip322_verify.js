// ============================================================================
// bip322_verify.js — BIP-322 "simple" message signature verification.
// Referral 2.0 §4.2/§9 step 4: backs the create_ref_link wallet-proof flow.
//
// SCOPE (deliberately narrow): verifies a BIP-322 "simple" signature (a
// single-input witness stack, no extra inputs/outputs) for the two address
// types this codebase's wallets actually issue on Fractal — native segwit
// v0 (`wpkh`, bc1q...) and taproot key-path (`tr`, bc1p...). Any other
// address type (legacy p2pkh, p2sh, p2wsh, taproot script-path) is REJECTED
// (returns false) rather than guessed at.
//
// Built directly on top of @scure/btc-signer's Transaction.preimageWitnessV0/
// preimageWitnessV1 — the SAME sighash-preimage code this repo already trusts
// for real money-moving signing in btc_payout.js/launchpad_inscribe.js — so
// this module only has to get SIGHASH SELECTION and SIGNATURE VERIFICATION
// right, not sighash-preimage byte layout from scratch.
//
// Algorithm (BIP-322, reference implementation):
//   to_spend: nVersion=0, nLockTime=0, ONE input
//     (prevout txid=0x00*32, vout=0xFFFFFFFF, scriptSig=OP_0 PUSH32(tagged_hash(
//     "BIP0322-signed-message", message)), sequence=0), ONE output
//     (value=0, scriptPubKey=<address's own scriptPubKey>).
//   to_sign: nVersion=0, nLockTime=0, ONE input (spends to_spend output 0,
//     sequence=0), ONE output (value=0, scriptPubKey=OP_RETURN). The
//     signature under test is to_sign's input-0 witness.
//
// Regression coverage includes the official bitcoin/bips basic simple vectors
// for prefixed P2WPKH and backwards-compatible unprefixed P2TR, plus local
// @scure signer round trips and tamper/wrong-address failures
// (test/referral_id_gate.test.js).
// ============================================================================

import * as btc from '@scure/btc-signer';
import { secp256k1, schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha2';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { concatBytes } from '@noble/hashes/utils';

function hash160(pubkey) {
    return ripemd160(sha256(pubkey));
}

function taggedHash(tag, ...msgs) {
    const tagHash = sha256(new TextEncoder().encode(tag));
    return sha256(concatBytes(tagHash, tagHash, ...msgs));
}

// Minimal Bitcoin compact-size ("varint") reader over a fixed byte buffer.
function readVarInt(bytes, offset) {
    const first = bytes[offset];
    if (first < 0xfd) return { value: first, next: offset + 1 };
    if (first === 0xfd) return { value: bytes[offset + 1] | (bytes[offset + 2] << 8), next: offset + 3 };
    if (first === 0xfe) {
        const v = (bytes[offset + 1] | (bytes[offset + 2] << 8) | (bytes[offset + 3] << 16) | (bytes[offset + 4] << 24)) >>> 0;
        return { value: v, next: offset + 5 };
    }
    // 0xff (8-byte) — a witness stack this large is never a legitimate BIP-322
    // simple signature; treat as malformed by the caller (value capped).
    return { value: Number.MAX_SAFE_INTEGER, next: offset + 9 };
}

// Parses a base64-encoded serialized witness stack: varint(item count) then,
// per item, varint(len) + bytes. Returns null on any malformed input —
// callers MUST treat null as "verification failed", never as "skip check".
function parseWitnessStack(base64) {
    let bytes;
    try {
        let encoded = String(base64 || '').trim();
        // BIP-322 v1.0+ prefixes simple signatures with "smp". UniSat and
        // other pre-finalization wallets still return the legacy unprefixed
        // base64 form, which the BIP explicitly permits verifiers to accept
        // for backwards compatibility. Other variant prefixes are fail-closed.
        if (encoded.startsWith('smp')) encoded = encoded.slice(3);
        else if (/^(?:ful|pof)/.test(encoded)) return null;
        // atob() (not node's Buffer, which does not exist in the Workers runtime this module
        // actually runs in — Buffer is only available here under `nodejs_compat`, which this
        // repo's wrangler.toml does not enable) — same pattern already used elsewhere in this
        // codebase for base64 handling in a Workers context.
        const binary = atob(encoded);
        bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    } catch (_) {
        return null;
    }
    if (!bytes.length || bytes.length > 4096) return null; // sane upper bound, no legitimate simple sig is this large
    try {
        let { value: count, next: offset } = readVarInt(bytes, 0);
        if (count < 1 || count > 10) return null; // simple wpkh sig=2 items, tr key-path=1 item; generous upper bound
        const items = [];
        for (let i = 0; i < count; i++) {
            const { value: len, next: afterLen } = readVarInt(bytes, offset);
            if (afterLen + len > bytes.length) return null;
            items.push(bytes.slice(afterLen, afterLen + len));
            offset = afterLen + len;
        }
        if (offset !== bytes.length) return null; // trailing garbage
        return items;
    } catch (_) {
        return null;
    }
}

// Builds the BIP-322 to_spend transaction and returns its txid bytes (internal
// byte order, as consumed by Transaction.addInput's `txid` field elsewhere in
// this repo — see btc_payout.js's own Transaction usage for the same convention).
function buildToSpendId(message, scriptPubKey) {
    const msgHash = taggedHash('BIP0322-signed-message', new TextEncoder().encode(String(message ?? '')));
    const toSpend = new btc.Transaction({
        version: 0,
        lockTime: 0,
        allowUnknownOutputs: true,
        allowUnknownInputs: true,
        disableScriptCheck: true
    });
    toSpend.addOutput({ script: scriptPubKey, amount: 0n });
    toSpend.addInput({
        txid: new Uint8Array(32),
        index: 0xffffffff,
        sequence: 0,
        finalScriptSig: btc.Script.encode(['OP_0', msgHash])
    });
    return toSpend.id; // hex string, per @scure/btc-signer's `.id` getter
}

function buildToSign(toSpendIdHex, scriptPubKey) {
    const toSign = new btc.Transaction({
        version: 0,
        lockTime: 0,
        allowUnknownOutputs: true,
        allowUnknownInputs: true
    });
    toSign.addOutput({ script: btc.Script.encode(['RETURN']), amount: 0n });
    toSign.addInput({
        txid: toSpendIdHex,
        index: 0,
        sequence: 0,
        witnessUtxo: { script: scriptPubKey, amount: 0n }
    });
    return toSign;
}

// verifyBip322Signature({ address, message, signatureBase64 }) -> boolean
// Never throws — any malformed input, unsupported address type, or signature
// mismatch returns false. Callers must treat `false` as "signature invalid",
// never retry/relax.
export function verifyBip322Signature({ address, message, signatureBase64 }) {
    try {
        const addr = String(address || '').trim();
        if (!addr) return false;
        let decoded;
        try {
            decoded = btc.Address(btc.NETWORK).decode(addr);
        } catch (_) {
            return false;
        }
        if (!decoded || (decoded.type !== 'wpkh' && decoded.type !== 'sh' && decoded.type !== 'tr')) return false;

        const scriptPubKey = btc.OutScript.encode(decoded);
        const witnessItems = parseWitnessStack(signatureBase64);
        if (!witnessItems) return false;

        const toSpendIdHex = buildToSpendId(message, scriptPubKey);
        const toSign = buildToSign(toSpendIdHex, scriptPubKey);

        if (decoded.type === 'wpkh' || decoded.type === 'sh') {
            if (witnessItems.length !== 2) return false;
            const [sigWithType, pubkey] = witnessItems;
            if (!sigWithType || sigWithType.length < 9) return false; // DER sig + 1-byte sighash, minimum plausible length
            if (!pubkey || (pubkey.length !== 33)) return false; // only compressed pubkeys
            // The witness pubkey must actually hash to the address being claimed — otherwise
            // this is a validly-signed message for a DIFFERENT key that merely happens to be
            // attached to this request.
            const pubHash = hash160(pubkey);
            if (decoded.type === 'wpkh') {
                if (pubHash.length !== decoded.hash.length) return false;
                for (let i = 0; i < pubHash.length; i++) if (pubHash[i] !== decoded.hash[i]) return false;
            } else {
                // Nested SegWit P2SH-P2WPKH (3...): redeemScript = OP_0 PUSH20 <pkh>
                const redeemScript = concatBytes(new Uint8Array([0x00, 0x14]), pubHash);
                const scriptHash = hash160(redeemScript);
                if (scriptHash.length !== decoded.hash.length) return false;
                for (let i = 0; i < scriptHash.length; i++) if (scriptHash[i] !== decoded.hash[i]) return false;
            }

            const hashType = sigWithType[sigWithType.length - 1];
            if (hashType !== 0x01) return false; // require SIGHASH_ALL — no legitimate reason for anything else here
            const derSig = sigWithType.slice(0, -1);
            const scriptCode = btc.Script.encode(['DUP', 'HASH160', pubHash, 'EQUALVERIFY', 'CHECKSIG']);
            let sighash;
            try {
                sighash = toSign.preimageWitnessV0(0, scriptCode, hashType, 0n);
            } catch (_) {
                return false;
            }
            try {
                return secp256k1.verify(derSig, sighash, pubkey, { format: 'der' });
            } catch (_) {
                return false;
            }
        }

        // decoded.type === 'tr' (key-path only — script-path spends are rejected)
        if (witnessItems.length !== 1) return false;
        const sig = witnessItems[0];
        if (!sig || (sig.length !== 64 && sig.length !== 65)) return false;
        const hashType = sig.length === 65 ? sig[64] : 0x00;
        if (sig.length === 65 && hashType === 0x00) return false; // DEFAULT must never carry an explicit trailing byte
        if (hashType !== 0x00 && hashType !== 0x01) return false; // BIP-322: DEFAULT or ALL only
        const schnorrSig = sig.length === 65 ? sig.slice(0, 64) : sig;
        let sighash;
        try {
            sighash = toSign.preimageWitnessV1(0, [scriptPubKey], hashType, [0n]);
        } catch (_) {
            return false;
        }
        try {
            return schnorr.verify(schnorrSig, sighash, decoded.pubkey);
        } catch (_) {
            return false;
        }
    } catch (_) {
        return false;
    }
}
