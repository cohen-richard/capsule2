import { openStore } from '../../src/core/store.js';
import { QubicRpc } from '../../src/chain/rpc.js';
import { tick } from '../../src/watcher.js';

/**
 * Serverless replacement for the long-running watcher: one bounded
 * reconciliation pass per cron firing. Idempotent, so a missed or duplicated
 * firing costs nothing — the next pass picks the work back up.
 */
export default async function handler(req, res) {
  // Vercel signs cron invocations with CRON_SECRET; without the check the
  // endpoint is a free way for anyone to burn our RPC quota.
  const auth = req.headers.authorization;
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const db = await openStore();
  const started = Date.now();
  const result = await tick(db, new QubicRpc(), {
    // Stay inside the function's execution budget rather than being killed
    // mid-pass; whatever is left is picked up next firing.
    deadline: started + Number(process.env.QPAY_CRON_BUDGET_MS ?? 45_000),
  });
  res.status(200).json({ ...result, tookMs: Date.now() - started });
}
