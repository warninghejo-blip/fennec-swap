# Fennec Swap — Fractal Bitcoin DEX, Bonding-Curve Launchpad & BIP-322 Primitives

**Live App:** [fennecfb.com](https://fennecfb.com) · **X:** [@FennecBTC](https://x.com/FennecBTC)

Fennec is an edge-native DeFi and identity platform on **Fractal Bitcoin** — combining BRC-20 / FB swaps on InSwap, a fair bonding-curve token launchpad, **Fennec ID** recursive inscriptions, and verifiable reserve accounting built on Cloudflare Workers, D1, KV, `@scure/btc-signer`, and `@noble/curves`.

This open-source repository publishes Fennec's core cryptographic verification, wallet authentication, satoshi accounting, and bonding-curve primitives alongside the system architecture specification.

---

## Key Components

| Module | File | Description |
|---|---|---|
| **BIP-322 Signature Verifier** | [`src/bip322_verify.js`](./src/bip322_verify.js) | Strict fail-closed BIP-322 "simple" signature verifier for native SegWit (`P2WPKH`), nested SegWit (`P2SH-P2WPKH`), and Taproot key-path (`P2TR`) addresses on `@scure/btc-signer` and `@noble/curves/secp256k1`. Zero Node `Buffer` dependency — runs natively in Cloudflare Workers and Node.js. |
| **Wallet Auth & Step-Up Sessions** | [`src/ref_wallet_auth.js`](./src/ref_wallet_auth.js) | Single-use, nonce-protected, origin-bound BIP-322 challenge/session issuance and withdrawal step-up verification backed by atomic SQLite / Cloudflare D1 batches. |
| **Exact BigInt Satoshi & Reserve Math** | [`src/sats_math.js`](./src/sats_math.js) | Zero-float `BigInt` satoshi conversion (`1 FB = 100,000,000 sats`), launchpad liability aggregation, and Proof-of-Reserves shard coverage evaluation. |
| **Bonding-Curve Math** | [`src/bonding_curve.js`](./src/bonding_curve.js) | Deterministic linear bonding-curve pricing, integral buy/sell settlement, fee calculation (standard `2%` vs Fennec ID `1%`), and graduation LP split helpers. |
| **System Architecture** | [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | End-to-end overview of Fennec Swap, Fair Launchpad graduation to InSwap DEX, Proof-of-Reserves honest-claim boundaries, and Fennec ID recursive inscriptions. |

---

## Architecture Overview

```
┌──────────────────────────────────────────────────────────┐
│     Browser / Wallet UI (fennecfb.com — Cloudflare Pages) │
│   Swap · Fair Launchpad · Fennec ID · Proof of Reserves   │
│         UniSat / Fractal Bitcoin BIP-322 Signing          │
└────────────────────────────┬─────────────────────────────┘
                             │ HTTPS
┌────────────────────────────▼─────────────────────────────┐
│        Edge API (Cloudflare Workers + D1 + KV)           │
│  BIP-322 Auth · Bonding Curve · Payout Fencing · PoR     │
└────────────────────────────┬─────────────────────────────┘
                             │
         ┌───────────────────┴───────────────────┐
         ▼                                       ▼
┌──────────────────────┐              ┌──────────────────────┐
│  UniSat InSwap API   │              │  Fractal Bitcoin     │
│  sFB / BRC-20 Pools  │              │  Mempool & UTXOs     │
│  DEX Liquidity       │              │  Recursive Inscr.    │
└──────────────────────┘              └──────────────────────┘
```

---

## Quick Start & Tests

Requires Node.js `>= 18`.

```bash
npm install
npm test
```

Running `npm test` executes the unit tests in [`test/launch_math.test.js`](./test/launch_math.test.js) and [`test/sats_math.test.js`](./test/sats_math.test.js) via the built-in Node test runner (`node --test`).

### Example: Verifying a BIP-322 Signature

```js
import { verifyBip322Signature } from './src/bip322_verify.js';

const isValid = verifyBip322Signature({
    address: 'bc1p...',
    message: 'Fennec Referral Authorization\nDomain: fennecfb.com\n...',
    signatureBase64: '<base64 BIP-322 simple witness>'
});
```

---

## Security & Honest-Claim Boundaries

- **Fail-closed cryptography:** `verifyBip322Signature` rejects malformed witness stacks, unsupported address types, non-`SIGHASH_ALL` SegWit signatures, and Taproot script-path spends.
- **No floating-point money math:** Reserve snapshots and liability ledgers run exclusively in `BigInt` satoshis (`src/sats_math.js`).
- **Transparent Proof-of-Reserves:** Reserve snapshots compare published D1 liabilities against disclosed treasury custody balances across InSwap (`sFB`) and confirmed on-chain Fractal Bitcoin (`FB`), clearly documenting snapshot boundaries (see [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)).
- See [`SECURITY.md`](./SECURITY.md) for responsible disclosure.

---

## Links

- **Live App:** [https://fennecfb.com](https://fennecfb.com)
- **X:** [@FennecBTC](https://x.com/FennecBTC)

---

## License

MIT
