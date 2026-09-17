import {
  AFFILIATE_RATE_PERMILLE,
  FEE_RATE_DENOMINATOR,
  FEE_RATE_PERMILLE,
  MIN_FEE_QU,
  MIN_PAYMENT_QU,
  PROMO_RATE_MAX_PERMILLE,
  PROMO_RATE_MIN_PERMILLE,
} from './constants.js';

/**
 * Clamp a requested promo rate the way the contract does. Rates outside the
 * band are silently pulled back in, so quoting an out-of-band rate would make
 * the gateway disagree with the chain.
 */
export function clampPromoRate(permille) {
  const r = BigInt(permille);
  if (r < PROMO_RATE_MIN_PERMILLE) return PROMO_RATE_MIN_PERMILLE;
  if (r > PROMO_RATE_MAX_PERMILLE) return PROMO_RATE_MAX_PERMILLE;
  return r;
}

/**
 * Quote a payment before submitting it on-chain.
 *
 * @param {bigint|number|string} amountQu gross amount the payer sends, in QU
 * @param {object} [opts]
 * @param {bigint|number} [opts.ratePermille] seller's effective rate (promo or standard)
 * @param {boolean} [opts.hasAffiliate] whether the seller has an active affiliate
 * @returns {{gross: bigint, fee: bigint, net: bigint, affiliateCut: bigint,
 *            protocolFee: bigint, ratePermille: bigint, effectiveRateBps: number}}
 */
export function quote(amountQu, opts = {}) {
  const gross = BigInt(amountQu);
  if (gross < MIN_PAYMENT_QU) {
    throw new RangeError(
      `payment of ${gross} QU is below the contract minimum of ${MIN_PAYMENT_QU} QU`,
    );
  }

  const ratePermille =
    opts.ratePermille === undefined
      ? FEE_RATE_PERMILLE
      : clampPromoRate(opts.ratePermille);

  // Integer math, truncating, same as the contract.
  let fee = (gross * ratePermille) / FEE_RATE_DENOMINATOR;
  if (fee < MIN_FEE_QU) fee = MIN_FEE_QU;
  // A tiny payment could otherwise owe more fee than it carries.
  if (fee > gross) fee = gross;

  const affiliateCut = opts.hasAffiliate
    ? (fee * AFFILIATE_RATE_PERMILLE) / FEE_RATE_DENOMINATOR
    : 0n;

  return {
    gross,
    fee,
    net: gross - fee,
    affiliateCut,
    protocolFee: fee - affiliateCut,
    ratePermille,
    effectiveRateBps: Number((fee * 10_000n) / gross),
  };
}

/**
 * What an affiliate earns on a given volume, in QU. This is the referral
 * revenue line: 5% of a 0.75% fee = 3.75 basis points of volume.
 */
export function affiliateRevenue(volumeQu, ratePermille = FEE_RATE_PERMILLE) {
  const fee = (BigInt(volumeQu) * clampPromoRate(ratePermille)) / FEE_RATE_DENOMINATOR;
  return (fee * AFFILIATE_RATE_PERMILLE) / FEE_RATE_DENOMINATOR;
}

/** Fee a card processor would have taken, for the savings pitch (in QU). */
export function stripeEquivalentFee(grossQu, quPerUsd) {
  const gross = BigInt(grossQu);
  const fixed = quPerUsd ? BigInt(Math.round(0.3 * Number(quPerUsd))) : 0n;
  return (gross * 29n) / 1000n + fixed;
}
