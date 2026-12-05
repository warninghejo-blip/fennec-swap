# Fennec Architecture Overview

## 1. Platform Components

Fennec (`https://fennecfb.com`) operates on **Fractal Bitcoin** with an edge-first stack:

- **Frontend:** Static SPA deployed on Cloudflare Pages supporting UniSat and BIP-322 compatible Fractal Bitcoin wallets.
- **Edge API:** Cloudflare Workers backed by Cloudflare D1 (transactional SQLite ledger) and KV (rate-limited public snapshots and caches).
- **Bitcoin Cryptography:** Pure JS/ESM cryptographic primitives (`@scure/btc-signer`, `@noble/curves/secp256k1`, `@noble/hashes`) without Node-specific `Buffer` polyfills.

---

## 2. Fair Bonding-Curve Launchpad Lifecycle

```
CREATE ──▶ BONDING CURVE ──▶ GRADUATION ──▶ INSWAP DEX
```

1. **Token Creation:** Validates ticker availability against both the Fractal Bitcoin BRC-20 indexer and local D1 registry. Total supply is fixed (`1,000,000,000` tokens: `80%` bonding-curve sale, `20%` DEX liquidity pool).
2. **Bonding Curve Trading:** Users buy and sell against the curve using `sFB` settled via InSwap transfers signed with BIP-322. Standard trading fee is `2%` (discounted to `1%` for verified Fennec ID holders), with creator fee accrual tracked per launch.
3. **Graduation:** Once the sale allocation is fully purchased, the launch transitions from `active` → `graduating` → `graduated`, deploying the BRC-20 asset and seeding the InSwap liquidity pool with the collected FB reserve and reserved LP token supply.

---

## 3. BIP-322 Wallet Authentication (`src/bip322_verify.js`, `src/ref_wallet_auth.js`)

Wallet-authenticated endpoints avoid custodial passwords or long-lived JWT secrets:

1. **Challenge Creation:** Server issues a single-use, 5-minute challenge bound to `address`, `domain`, `origin`, `purpose` (`session_v1` or `withdraw_v1`), `scopes`, optional `request_id`/`intent`, and a 128-bit cryptographic nonce.
2. **BIP-322 Verification:** Client signs the structured message in their wallet. `verifyBip322Signature` reconstructs the BIP-322 `to_spend` and `to_sign` virtual transactions via `@scure/btc-signer` and verifies ECDSA (`P2WPKH` / `P2SH-P2WPKH`) or Schnorr (`P2TR` key-path) signatures directly against the address scriptPubKey.
3. **Atomic Exchange:** In a single D1 batch transaction, the challenge is marked `consumed_at` (guarded by `consumed_at IS NULL AND expires_at > now`) and a SHA-256-hashed bearer session token is persisted with a 15-minute TTL.

---

## 4. Proof-of-Reserves Accounting (`src/sats_math.js`)

Fennec publishes periodic reserve snapshots answering whether disclosed custody balances cover recorded launchpad obligations:

- **Liabilities (D1, read-only):** Sum of `real_fb_collected` across `active`/`queued`/`graduating` launches, unclaimed creator fees, and pending/withdrawable user payouts — all computed in exact `BigInt` satoshis.
- **Assets:** Disclosed treasury shard balances across InSwap (`sFB`) and confirmed on-chain Fractal Bitcoin UTXOs (`mempool.fractalbitcoin.io`), each fetched under strict per-upstream timeouts. Any failed upstream marks the snapshot `partial: true` rather than fabricating a green status.
- **Honest-Claim Boundary:** A green snapshot proves consistency between published D1 liabilities and disclosed custody balances at snapshot time. It does not prove upstream custodian solvency or prevent post-snapshot movement.

---

## 5. Fennec ID Recursive Inscriptions

Fennec ID issues composable on-chain identity cards on Fractal Bitcoin using recursive Ordinals inscriptions — referencing shared on-chain visual traits and library modules to minimize inscription weight while allowing dApps (and fee-discount checks inside Fennec Swap) to verify holder status directly from chain state.
