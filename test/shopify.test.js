import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { MockChain } from '../src/chain/mock.js';
import { openStore } from '../src/core/store.js';
import { createMerchant } from '../src/core/charges.js';
import {
  handleOrderCreated, markOrderPaid, toQu, verifyShopifyWebhook,
} from '../src/platforms/shopify.js';
import { reconcile, getCharge } from '../src/core/charges.js';

const SECRET = 'shpss_test_secret';
const sigFor = (body) =>
  createHmac('sha256', SECRET).update(body).digest('base64');

async function setup() {
  const db = await openStore(':memory:');
  const chain = new MockChain();
  const merchant = await createMerchant(db, {
    name: 'Acme Shop',
    sellerId: 'A'.repeat(60),
    platform: 'shopify',
    platformShop: 'acme.myshopify.com',
    platformToken: 'shpat_test',
  });
  return { db, chain, merchant };
}

test('shopify webhook signature is verified over raw bytes', () => {
  const body = Buffer.from(JSON.stringify({ id: 1, total_price: '10.00' }));
  assert.ok(verifyShopifyWebhook(SECRET, body, sigFor(body)));
  assert.ok(!verifyShopifyWebhook(SECRET, Buffer.concat([body, Buffer.from(' ')]), sigFor(body)));
  assert.ok(!verifyShopifyWebhook('wrong', body, sigFor(body)));
  assert.ok(!verifyShopifyWebhook(SECRET, body, 'not-base64-hmac'));
  assert.ok(!verifyShopifyWebhook(SECRET, body, undefined));
});

test('order total converts to QU, rounding up', () => {
  // 1 USD cent = 10 QU, so $10.00 = 1000 cents = 10_000 QU.
  assert.equal(toQu('10.00', 10n), 10_000n);
  // Rounds up rather than leaving the order a QU short.
  assert.equal(toQu('0.01', 3n), 3n);
  assert.throws(() => toQu('10.00', 0n), /stale/);
});

test('an order opens exactly one charge even if Shopify retries', async () => {
  const { db, chain, merchant } = await setup();
  chain.price = { price: 100n, stale: false };
  const order = { id: 55501, order_number: 1001, total_price: '20.00', currency: 'USD', financial_status: 'pending' };

  const first = await handleOrderCreated(db, chain, merchant, order);
  assert.equal(first.duplicate, false);
  assert.equal(first.amountQu, '200000'); // 2000 cents x 100

  const retry = await handleOrderCreated(db, chain, merchant, order);
  assert.equal(retry.duplicate, true);
  assert.equal(retry.chargeId, first.chargeId);

  const rows = await db.all('SELECT id FROM charges WHERE resource_id = ?', ['shopify:55501']);
  assert.equal(rows.length, 1);
});

test('an already-paid order is skipped', async () => {
  const { db, chain, merchant } = await setup();
  const out = await handleOrderCreated(db, chain, merchant, {
    id: 9, total_price: '5.00', financial_status: 'paid',
  });
  assert.match(out.skipped, /paid/);
});

test('a stale oracle price refuses to quote rather than guessing', async () => {
  const { db, chain, merchant } = await setup();
  chain.price = { price: 100n, stale: true };
  await assert.rejects(
    () => handleOrderCreated(db, chain, merchant, { id: 12, total_price: '5.00' }),
    /stale/,
  );
});

test('a settled charge marks the shopify order paid', async () => {
  const { db, chain, merchant } = await setup();
  chain.price = { price: 100n, stale: false };
  const { chargeId } = await handleOrderCreated(db, chain, merchant, {
    id: 777, order_number: 3, total_price: '20.00', currency: 'USD',
  });

  // Not settled yet -> no Admin API call.
  assert.deepEqual(
    await markOrderPaid(db, merchant, chargeId, { fetchImpl: () => { throw new Error('must not call'); } }),
    { ok: false, reason: 'not settled' },
  );

  // Payer identifies, pays, watcher reconciles.
  const charge = await getCharge(db, chargeId);
  await db.run('UPDATE charges SET payer_id = ? WHERE id = ?', ['B'.repeat(60), chargeId]);
  const key = await chain.computeReceiptKey({
    payer: 'B'.repeat(60), seller: merchant.seller_id,
    resourceId: charge.resource_id, nonce: BigInt(charge.nonce),
  });
  chain.settle(key, { amount: 200_000n, fee: 1_500n });
  assert.equal(await reconcile(db, chain, await getCharge(db, chargeId)), 'settled');

  const calls = [];
  const res = await markOrderPaid(db, merchant, chargeId, {
    fetchImpl: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 201 }; },
  });
  assert.deepEqual(res, { ok: true, orderId: 777 });
  assert.match(calls[0].url, /acme\.myshopify\.com\/admin\/api\/.*\/orders\/777\/transactions\.json$/);
  assert.equal(calls[0].init.headers['x-shopify-access-token'], 'shpat_test');
  assert.equal(JSON.parse(calls[0].init.body).transaction.amount, '20.00');
});
