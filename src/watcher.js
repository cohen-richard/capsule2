import { openStore } from './core/store.js';
import { QubicRpc } from './chain/rpc.js';
import { pendingCharges, reconcile } from './core/charges.js';
import { flushWebhooks } from './core/webhooks.js';

/**
 * One reconciliation pass: check every open charge against the chain, then
 * push whatever webhooks that produced. Safe to run concurrently with the API.
 */
export async function tick(db, chain, { deadline = Infinity, limit = 200 } = {}) {
  let changed = 0;
  for (const charge of await pendingCharges(db, limit)) {
    // A serverless pass has a hard execution budget: stop early and let the
    // next firing continue rather than being killed mid-update.
    if (Date.now() > deadline) break;
    try {
      const before = charge.status;
      const after = await reconcile(db, chain, charge);
      if (after !== before) changed++;
    } catch (err) {
      console.error(`reconcile ${charge.id}:`, err.message);
    }
  }
  const delivered = await flushWebhooks(db);
  return { changed, delivered };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = await openStore();
  const chain = new QubicRpc();
  const intervalMs = Number(process.env.QPAY_POLL_MS ?? 5000);
  const loop = async () => {
    const { changed, delivered } = await tick(db, chain).catch((e) => {
      console.error('tick failed:', e.message);
      return { changed: 0, delivered: 0 };
    });
    if (changed || delivered) console.log(`settled ${changed}, sent ${delivered}`);
    setTimeout(loop, intervalMs);
  };
  loop();
}
