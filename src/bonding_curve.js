// ============================================================================
// bonding_curve.js — Pure bonding-curve pricing, integral cost/refund,
// fee settlement, and graduation split math for Fennec Launchpad.
// ============================================================================

export const DEFAULT_SELL_FEE_RATE = 0.02;
export const FENNEC_ID_SELL_FEE_RATE = 0.01;
export const DEFAULT_LP_LOCK_DAYS = 180;

/**
 * Instantaneous token price on a linear bonding curve at cumulative `sold`.
 */
export function priceAt(startPrice, slope, sold) {
    return startPrice + slope * sold;
}

/**
 * Exact integral cost to purchase `dx` tokens starting from `sold`.
 */
export function buyCost(startPrice, slope, sold, dx) {
    return startPrice * dx + slope * (sold * dx + 0.5 * dx * dx);
}

/**
 * Exact integral gross refund when selling `dx` tokens from current `sold`.
 */
export function sellRefund(startPrice, slope, sold, dx) {
    return startPrice * dx + slope * (sold * dx - 0.5 * dx * dx);
}

/**
 * Quote net seller payout and retained protocol fee for a sell trade.
 */
export function quoteSellNet(startPrice, slope, sold, dx, feeRate = DEFAULT_SELL_FEE_RATE) {
    const grossRefund = sellRefund(startPrice, slope, sold, dx);
    const fee = grossRefund * feeRate;
    const netRefund = grossRefund - fee;
    return { grossRefund, fee, netRefund };
}

/**
 * Compute creator reserve share and DEX liquidity pool reserve at graduation.
 */
export function computeGraduationSplit(totalReserve, creatorPct = 5) {
    const creatorShare = totalReserve * (creatorPct / 100);
    const poolReserve = totalReserve - creatorShare;
    return { creatorShare, poolReserve };
}
