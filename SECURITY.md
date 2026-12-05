# Security Policy

## Scope

This policy covers Fennec Swap (`fennecfb.com`), the BIP-322 signature verifier (`src/bip322_verify.js`), wallet authentication flows (`src/ref_wallet_auth.js`), satoshi/reserve accounting (`src/sats_math.js`), and bonding-curve logic (`src/bonding_curve.js`).

## Cryptographic & Accounting Guarantees

- BIP-322 signature verification is strictly fail-closed and rejects malformed witness stacks, unverified pubkey hashes, and non-standard sighash flags.
- Authentication challenges are single-use, origin-bound, and consumed atomically to prevent replay attacks.
- All reserve and liability calculations use integer `BigInt` satoshis with zero floating-point conversion.

## Reporting a Vulnerability

Please **do not** disclose security vulnerabilities in public GitHub issues. Report findings privately via X DM ([@FennecBTC](https://x.com/FennecBTC)) or GitHub Private Vulnerability Reporting with reproduction details and impact assessment.
