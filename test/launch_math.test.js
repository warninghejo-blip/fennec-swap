// Unit tests for Fennec Launchpad bonding-curve pricing, sell fees, and graduation math.
// Run: npm test

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    priceAt,
    buyCost,
    sellRefund,
    quoteSellNet,
    computeGraduationSplit,
    DEFAULT_SELL_FEE_RATE,
    FENNEC_ID_SELL_FEE_RATE,
    DEFAULT_LP_LOCK_DAYS
} from '../src/bonding_curve.js';

test('priceAt: linear bonding curve', () => {
    assert.equal(priceAt(1, 0.01, 0), 1);
    assert.equal(priceAt(1, 0.01, 100), 2);
    assert.equal(priceAt(1, 0.01, 500), 6);
    assert.equal(priceAt(0.5, 0.001, 1000), 1.5);
});

test('priceAt: zero slope yields constant price', () => {
    assert.equal(priceAt(5, 0, 0), 5);
    assert.equal(priceAt(5, 0, 999), 5);
});

test('buyCost: exact integral of linear curve', () => {
    const cost = buyCost(1, 0.01, 0, 100);
    assert.ok(Math.abs(cost - 150) < 1e-9);
});

test('buyCost: sequential batches equal single lump-sum purchase', () => {
    const costAll = buyCost(1, 0.01, 0, 200);
    const cost1 = buyCost(1, 0.01, 0, 100);
    const cost2 = buyCost(1, 0.01, 100, 100);
    assert.ok(cost2 > cost1);
    assert.ok(Math.abs(costAll - (cost1 + cost2)) < 1e-9);
});

test('sellRefund: exact buy-sell round-trip symmetry', () => {
    const cost = buyCost(1, 0.01, 0, 100);
    const refund = sellRefund(1, 0.01, 100, 100);
    assert.ok(Math.abs(cost - refund) < 1e-9);
});

test('sellRefund: partial sell from top of curve', () => {
    const refund = sellRefund(1, 0.01, 200, 50);
    assert.ok(Math.abs(refund - 137.5) < 1e-9);
});

test('quoteSellNet: default 2% fee vs Fennec ID 1% discounted fee', () => {
    const standard = quoteSellNet(1, 0.01, 100, 50, DEFAULT_SELL_FEE_RATE);
    const discounted = quoteSellNet(1, 0.01, 100, 50, FENNEC_ID_SELL_FEE_RATE);
    assert.ok(standard.fee > 0);
    assert.ok(discounted.fee < standard.fee);
    assert.ok(Math.abs(discounted.fee - standard.fee / 2) < 1e-9);
    assert.ok(Math.abs(standard.netRefund - standard.grossRefund * 0.98) < 1e-9);
});

test('full lifecycle: create -> multi-buy -> sell -> sell-out -> graduate', () => {
    const startPrice = 0.5;
    const slope = 0.001;
    const saleSupply = 1000;

    let sold = 0;
    let reserve = 0;
    let feeCollected = 0;
    const balances = {};

    const buy1 = buyCost(startPrice, slope, sold, 400);
    sold += 400;
    reserve += buy1;
    balances.alice = 400;

    const buy2 = buyCost(startPrice, slope, sold, 300);
    sold += 300;
    reserve += buy2;
    balances.bob = 300;

    const { fee, netRefund } = quoteSellNet(startPrice, slope, sold, 100, DEFAULT_SELL_FEE_RATE);
    sold -= 100;
    reserve -= netRefund;
    feeCollected += fee;
    balances.alice -= 100;

    const buy3 = buyCost(startPrice, slope, sold, 400);
    sold += 400;
    reserve += buy3;
    balances.charlie = 400;

    assert.equal(sold, saleSupply);
    assert.equal(balances.alice + balances.bob + balances.charlie, saleSupply);
    assert.ok(feeCollected > 0);

    const { creatorShare, poolReserve } = computeGraduationSplit(reserve, 5);
    assert.ok(Math.abs(creatorShare + poolReserve - reserve) < 1e-9);
    assert.equal(DEFAULT_LP_LOCK_DAYS, 180);
});
