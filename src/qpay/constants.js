// Economic parameters hard-coded in the QPayhub smart contract
// (qubic/core PR #977, src/contracts/QPayhub.h). These are NOT negotiable:
// they are enforced on-chain. Mirrored here only to quote fees client-side
// before submitting a payment.

/** Standard protocol fee: 0.75% (75 permille of 10_000). */
export const FEE_RATE_PERMILLE = 75n;
export const FEE_RATE_DENOMINATOR = 10_000n;

/** An operator-granted promo rate is clamped to [0.25%, 0.75%]. */
export const PROMO_RATE_MIN_PERMILLE = 25n;
export const PROMO_RATE_MAX_PERMILLE = FEE_RATE_PERMILLE;

/** Fee floor and minimum accepted payment, both in QU. */
export const MIN_FEE_QU = 100n;
export const MIN_PAYMENT_QU = 100n;

/** Affiliate commission: 5% of the seller's fee, for 52 epochs (~12 months). */
export const AFFILIATE_RATE_PERMILLE = 500n;
export const AFFILIATE_TERM_EPOCHS = 52;

/** Receipts are pruned after this many epochs — consume before that. */
export const RECEIPT_RETENTION_EPOCHS = 2;

/** Oracle price is considered stale past this many ticks (~20-25 min). */
export const PRICE_STALE_TICKS = 4000;
/** The contract renews its price-feed subscription on this cadence. */
export const PRICE_FEED_RENEWAL_SECONDS = 16 * 60;

/**
 * Contract input types (function ordinals) used by this gateway.
 * NOTE: these must match the REGISTER_USER_FUNCTION order in QPayhub.h.
 * Override per-deployment with QPAY_INPUT_TYPES='{"GET_RECEIPT":1,...}'
 * rather than editing this file.
 */
export const INPUT_TYPE = {
  GET_RECEIPT: 1,
  COMPUTE_RECEIPT_KEY: 2,
  GET_INFO: 3,
  GET_QU_USD_PRICE: 4,
  GET_PROMO_RATE: 5,
  GET_AFFILIATE: 6,
};

/** Contract index of the deployed QPayhub SC on the target network. */
export const CONTRACT_INDEX = Number(process.env.QPAY_CONTRACT_INDEX ?? 0);

if (process.env.QPAY_INPUT_TYPES) {
  Object.assign(INPUT_TYPE, JSON.parse(process.env.QPAY_INPUT_TYPES));
}
