import test from 'node:test';
import assert from 'node:assert/strict';
import { affiliateRevenue, clampPromoRate, quote } from '../src/qpay/fees.js';

test('standard rate is 0.75% of gross', () => {
  const q = quote(1_000_000n);
  assert.equal(q.fee, 7_500n);
  assert.equal(q.net, 992_500n);
  assert.equal(q.effectiveRateBps, 75);
});

test('promo rate is clamped to the contract band', () => {
  assert.equal(clampPromoRate(10), 25n);   // below the 0.25% floor
  assert.equal(clampPromoRate(900), 75n);  // above the standard rate
  assert.equal(quote(1_000_000n, { ratePermille: 25 }).fee, 2_500n);
});

test('fee floor of 100 QU applies to small payments', () => {
  // 0.75% of 1000 QU is 7 QU, below the floor.
  assert.equal(quote(1_000n).fee, 100n);
});

test('payments below the contract minimum are rejected', () => {
  assert.throws(() => quote(99n), RangeError);
});

test('affiliate takes 5% of the fee, not of the volume', () => {
  const q = quote(1_000_000n, { hasAffiliate: true });
  assert.equal(q.affiliateCut, 375n);              // 5% of 7500
  assert.equal(q.protocolFee, q.fee - q.affiliateCut);
  assert.equal(affiliateRevenue(1_000_000n), 375n); // 3.75 bps of volume
});
