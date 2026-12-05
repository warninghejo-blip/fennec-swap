// Unit tests for exact BigInt satoshi parsing, formatting & Proof-of-Reserves accounting.
// Run: npm test

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    SATS_PER_FB,
    satsToBI,
    fbStrToSats,
    satsToFbString,
    aggregateLiabilities,
    evaluateReserveCoverage
} from '../src/sats_math.js';

test('satsToBI: parses strings, numbers, BigInts and truncates decimals', () => {
    assert.equal(satsToBI(100n), 100n);
    assert.equal(satsToBI('123456789'), 123456789n);
    assert.equal(satsToBI('12345.99'), 12345n);
    assert.equal(satsToBI('-500'), -500n);
    assert.equal(satsToBI('not-a-number'), 0n);
    assert.equal(satsToBI(null), 0n);
});

test('fbStrToSats & satsToFbString: exact 8-decimal round trip without floats', () => {
    assert.equal(fbStrToSats('1'), SATS_PER_FB);
    assert.equal(fbStrToSats('0.00000001'), 1n);
    assert.equal(fbStrToSats('12.34567891'), 1234567891n);
    assert.equal(fbStrToSats('12.34567891999'), 1234567891n); // truncates past 8th decimal
    assert.equal(satsToFbString(1234567891n), '12.34567891');
    assert.equal(satsToFbString(-1n), '-0.00000001');
    assert.equal(satsToFbString(0n), '0.00000000');
});

test('aggregateLiabilities: sums active curve principal, unclaimed creator fees and pending payouts', () => {
    const launches = [
        { status: 'active', real_fb_collected: '500000000', creator_fees_earned: '20000000', creator_fees_claimed: '5000000' },
        { status: 'graduated', real_fb_collected: '900000000', creator_fees_earned: '10000000', creator_fees_claimed: '10000000' },
        { status: 'graduating', real_fb_collected: '100000000', creator_fees_earned: '1000000', creator_fees_claimed: '0' }
    ];
    const holdings = [
        { pending_payout_fb: '25000000', withdrawable_fb: '10000000' }
    ];
    const res = aggregateLiabilities(launches, holdings);
    // curve: 5 + 1 = 6 FB; fees: 0.15 + 0 + 0.01 = 0.16 FB; payouts: 0.35 FB => 6.51 FB
    assert.equal(res.curve_principal_fb, '6.00000000');
    assert.equal(res.creator_fees_unclaimed_fb, '0.16000000');
    assert.equal(res.pending_payouts_fb, '0.35000000');
    assert.equal(res.total_fb, '6.51000000');
});

test('evaluateReserveCoverage: green only when healthy and fully backed', () => {
    const ok = evaluateReserveCoverage(651_000_000n, [
        { source_ok: true, inswap_sfb_sats: '500000000', onchain_fb_sats: '200000000' }
    ]);
    assert.equal(ok.backed, true);
    assert.equal(ok.partial, false);
    assert.equal(ok.surplus_fb, '0.49000000');

    const degraded = evaluateReserveCoverage(651_000_000n, [
        { source_ok: false, inswap_sfb_sats: '900000000', onchain_fb_sats: '0' }
    ]);
    assert.equal(degraded.backed, false);
    assert.equal(degraded.partial, true);
});
