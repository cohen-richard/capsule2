import { createHmac, timingSafeEqual } from 'node:crypto';
import { createCharge, getCharge } from '../core/charges.js';

/**
 * Shopify integration.
 *
 * SCOPE, READ THIS FIRST: Shopify's native checkout only accepts a third-party
 * payment method from an approved Payments App Provider — an application and
 * review process, not something a webhook can shortcut. So this integrates at
 * the layer that IS open to any app:
 *
 *   1. the merchant adds QPay as a manual/offsite payment method
 *   2. Shopify fires orders/create with financial_status = pending
 *   3. we open a QPay charge and hand the buyer a pay link
 *   4. when the receipt settles on chain, we mark the order paid via the
 *      Admin API
 *
 * The buyer pays outside Shopify's checkout. That is a real UX step, not a
 * detail: budget for it before pitching Shopify merchants.
 */

/** Shopify signs webhooks as base64 HMAC-SHA256 of the RAW body. */
export function verifyShopifyWebhook(secret, rawBody, header) {
  if (!secret || !header) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  let given;
  try { given = Buffer.from(String(header), 'base64'); } catch { return false; }
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Convert a Shopify money amount ("20.00") to QU.
 *
 * `quPerCent` is how many QU one USD cent buys, as the contract's oracle
 * reports it. Cents are the unit Shopify settles in, so working in them keeps
 * the conversion exact — no float rounding between the quote and the receipt
 * the chain will later hold us to.
 */
export function toQu(amount, quPerCent) {
  if (!quPerCent || BigInt(quPerCent) <= 0n) {
    throw new Error('no usable QU/USD price: oracle is stale');
  }
  const cents = BigInt(Math.round(Number(amount) * 100));
  if (cents <= 0n) throw new Error(`invalid order total: ${amount}`);
  return cents * BigInt(quPerCent);
}

/** Handle an orders/create webhook: open a charge for the order. */
export async function handleOrderCreated(db, chain, merchant, order) {
  if (order.financial_status && order.financial_status !== 'pending') {
    return { skipped: `financial_status=${order.financial_status}` };
  }
  const existing = await db.get(
    'SELECT * FROM charges WHERE merchant_id = ? AND resource_id = ?',
    [merchant.id, `shopify:${order.id}`],
  );
  // Shopify retries webhooks; one order must never open two charges.
  if (existing) return { chargeId: existing.id, duplicate: true };

  const { price, stale } = await chain.getQuUsdPrice();
  if (stale) throw new Error('oracle price is stale; refusing to quote an order');

  const charge = await createCharge(db, chain, merchant, {
    amountQu: toQu(order.total_price, price),
    resourceId: `shopify:${order.id}`,
    metadata: {
      shopifyOrderId: order.id,
      orderNumber: order.order_number,
      email: order.email,
      currency: order.currency,
      totalPrice: order.total_price,
    },
  });
  return { chargeId: charge.id, amountQu: charge.amount_qu, duplicate: false };
}

/**
 * Mark the Shopify order paid once the chain receipt settled. Called from the
 * charge.settled transition, not from Shopify.
 */
export async function markOrderPaid(db, merchant, chargeId, { fetchImpl = globalThis.fetch } = {}) {
  const charge = await getCharge(db, chargeId);
  if (!charge || charge.status === 'pending') return { ok: false, reason: 'not settled' };
  const orderId = JSON.parse(charge.metadata ?? '{}').shopifyOrderId;
  if (!orderId) return { ok: false, reason: 'not a shopify charge' };

  const res = await fetchImpl(
    `https://${merchant.platform_shop}/admin/api/2025-07/orders/${orderId}/transactions.json`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-shopify-access-token': merchant.platform_token,
      },
      body: JSON.stringify({
        transaction: {
          kind: 'sale',
          status: 'success',
          amount: JSON.parse(charge.metadata).totalPrice,
          gateway: 'qpay',
        },
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!res.ok) throw new Error(`shopify transactions.json -> ${res.status}`);
  return { ok: true, orderId };
}
