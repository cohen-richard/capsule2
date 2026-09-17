import test from 'node:test';
import assert from 'node:assert/strict';
import { MockChain } from '../src/chain/mock.js';
import { createCharge, createMerchant, getCharge, reconcile } from '../src/core/charges.js';
import { flushWebhooks, sign, verify } from '../src/core/webhooks.js';
import { tick } from '../src/watcher.js';

const SELLER = 'A'.repeat(60);
const PAYER = 'B'.repeat(60);

async function setup() {
  const { openStore } = await import('../src/core/store.js');
  const db = await openStore(':memory:');
  const chain = new MockChain();
  const merchant = await createMerchant(db, {
    name: 'Acme', sellerId: SELLER, webhookUrl: 'https://merchant.test/hook',
  });
  return { db, chain, merchant };
}

test('a charge settles once the receipt appears on chain', async () => {
  const { db, chain, merchant } = await setup();
  const charge = await createCharge(db, chain, merchant, {
    amountQu: 1_000_000n, resourceId: 'ebook-42', payerId: PAYER,
  });
  assert.equal(charge.status, 'pending');
  assert.ok(charge.receipt_key, 'receipt key is pinned when the payer is known');

  // Nothing on chain yet.
  assert.equal(await reconcile(db, chain, await getCharge(db, charge.id)), 'pending');

  chain.settle(charge.receipt_key, { amount: 1_000_000n, fee: 7_500n });
  assert.equal(await reconcile(db, chain, await getCharge(db, charge.id)), 'settled');

  const settled = await getCharge(db, charge.id);
  assert.equal(settled.net_qu, '992500');
  assert.ok(settled.settled_at);
});

test('reconcile is idempotent and emits one webhook per transition', async () => {
  const { db, chain, merchant } = await setup();
  const charge = await createCharge(db, chain, merchant, {
    amountQu: 500_000n, resourceId: 'seat-1', payerId: PAYER,
  });
  chain.settle(charge.receipt_key, { amount: 500_000n, fee: 3_750n });

  for (let i = 0; i < 3; i++) await reconcile(db, chain, await getCharge(db, charge.id));
  const events = await db.all('SELECT type FROM webhook_events WHERE charge_id = ?', [charge.id]);
  assert.deepEqual(events.map((e) => e.type), ['charge.settled']);
});

test('consumption is reported after settlement', async () => {
  const { db, chain, merchant } = await setup();
  const charge = await createCharge(db, chain, merchant, {
    amountQu: 200_000n, resourceId: 'licence-x', payerId: PAYER,
  });
  chain.settle(charge.receipt_key, { amount: 200_000n, fee: 1_500n });
  await reconcile(db, chain, await getCharge(db, charge.id));

  chain.settle(charge.receipt_key, { amount: 200_000n, fee: 1_500n, consumed: true });
  assert.equal(await reconcile(db, chain, await getCharge(db, charge.id)), 'consumed');
  assert.deepEqual(
    (await db.all(
      'SELECT type FROM webhook_events WHERE charge_id = ? ORDER BY seq',
      [charge.id],
    )).map((e) => e.type),
    ['charge.settled', 'charge.consumed'],
  );
});

test('an unpaid charge expires once the receipt window has elapsed', async () => {
  const { db, chain, merchant } = await setup();
  const charge = await createCharge(db, chain, merchant, {
    amountQu: 300_000n, resourceId: 'ticket-9', payerId: PAYER,
  });
  chain.state.epoch += 3; // past RECEIPT_RETENTION_EPOCHS
  assert.equal(await reconcile(db, chain, await getCharge(db, charge.id)), 'expired');
});

test('underpayment does not settle the charge', async () => {
  const { db, chain, merchant } = await setup();
  const charge = await createCharge(db, chain, merchant, {
    amountQu: 1_000_000n, resourceId: 'course-1', payerId: PAYER,
  });
  chain.settle(charge.receipt_key, { amount: 400_000n, fee: 3_000n });
  assert.equal(await reconcile(db, chain, await getCharge(db, charge.id)), 'pending');
  assert.equal((await getCharge(db, charge.id)).status, 'pending');
});

test('webhook signatures verify and reject tampering', () => {
  const payload = JSON.stringify({ type: 'charge.settled' });
  const header = sign('whsec_test', payload);
  assert.ok(verify('whsec_test', payload, header));
  assert.ok(!verify('whsec_test', `${payload} `, header));
  assert.ok(!verify('whsec_other', payload, header));
});

test('webhook delivery retries with backoff, then succeeds', async () => {
  const { db, chain, merchant } = await setup();
  const charge = await createCharge(db, chain, merchant, {
    amountQu: 1_000_000n, resourceId: 'r', payerId: PAYER,
  });
  chain.settle(charge.receipt_key, { amount: 1_000_000n, fee: 7_500n });
  await reconcile(db, chain, await getCharge(db, charge.id));

  const received = [];
  let failNext = true;
  const fetchImpl = async (url, init) => {
    received.push({ url, sig: init.headers['qpay-signature'], body: init.body });
    if (failNext) { failNext = false; return { ok: false, status: 500 }; }
    return { ok: true, status: 200 };
  };

  assert.equal(await flushWebhooks(db, { fetchImpl }), 0);
  const pending = await db.get('SELECT * FROM webhook_events');
  assert.equal(pending.attempts, 1);
  assert.ok(pending.next_try_at > Date.now(), 'retry is scheduled in the future');

  // Due again later.
  assert.equal(await flushWebhooks(db, { fetchImpl, now: pending.next_try_at }), 1);
  assert.ok((await db.get('SELECT delivered_at FROM webhook_events')).delivered_at);
  assert.ok(verify(merchant.webhook_secret, received[1].body, received[1].sig));
});

test('the watcher pass settles and delivers in one tick', async () => {
  const { db, chain, merchant } = await setup();
  const charge = await createCharge(db, chain, merchant, {
    amountQu: 1_000_000n, resourceId: 'bundle', payerId: PAYER,
  });
  chain.settle(charge.receipt_key, { amount: 1_000_000n, fee: 7_500n });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200 });
  try {
    assert.deepEqual(await tick(db, chain), { changed: 1, delivered: 1 });
  } finally {
    globalThis.fetch = origFetch;
  }
});
