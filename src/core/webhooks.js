import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

const MAX_ATTEMPTS = 8;

/** Exponential backoff: 5s, 25s, 2m, 10m, 52m, ... capped at 6h. */
function backoffMs(attempt) {
  return Math.min(5_000 * 5 ** attempt, 6 * 60 * 60 * 1000);
}

export function enqueueWebhook(db, charge, type, data) {
  const payload = JSON.stringify({
    id: `evt_${randomUUID().replaceAll('-', '')}`,
    type,
    created: Date.now(),
    data: { chargeId: charge.id, resourceId: charge.resource_id, ...data },
  });
  db.prepare(
    `INSERT INTO webhook_events (id, merchant_id, charge_id, type, payload, next_try_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(`whe_${randomUUID().replaceAll('-', '')}`, charge.merchant_id, charge.id,
    type, payload, Date.now());
}

/**
 * Sign like Stripe does, so merchants can reuse a verification pattern they
 * already know: the timestamp is inside the signed payload, which is what
 * makes a captured delivery non-replayable.
 */
export function sign(secret, payload, timestamp = Date.now()) {
  const mac = createHmac('sha256', secret)
    .update(`${timestamp}.${payload}`)
    .digest('hex');
  return `t=${timestamp},v1=${mac}`;
}

export function verify(secret, payload, header, toleranceMs = 5 * 60 * 1000) {
  const parts = Object.fromEntries(
    String(header).split(',').map((p) => p.split('=', 2)),
  );
  if (!parts.t || !parts.v1) return false;
  if (Math.abs(Date.now() - Number(parts.t)) > toleranceMs) return false;
  const expected = createHmac('sha256', secret)
    .update(`${parts.t}.${payload}`)
    .digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Deliver every due event once. Returns how many were delivered. */
export async function flushWebhooks(db, { fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  const due = db.prepare(
    `SELECT e.*, m.webhook_url, m.webhook_secret
     FROM webhook_events e JOIN merchants m ON m.id = e.merchant_id
     WHERE e.delivered_at IS NULL AND e.next_try_at <= ? AND e.attempts < ?
     ORDER BY e.next_try_at LIMIT 100`,
  ).all(now, MAX_ATTEMPTS);

  let delivered = 0;
  for (const evt of due) {
    if (!evt.webhook_url) continue;
    try {
      const res = await fetchImpl(evt.webhook_url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'qpay-signature': sign(evt.webhook_secret, evt.payload),
        },
        body: evt.payload,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      db.prepare('UPDATE webhook_events SET delivered_at = ?, attempts = attempts + 1 WHERE id = ?')
        .run(Date.now(), evt.id);
      delivered++;
    } catch (err) {
      db.prepare(
        `UPDATE webhook_events SET attempts = attempts + 1, next_try_at = ?, last_error = ?
         WHERE id = ?`,
      ).run(now + backoffMs(evt.attempts), String(err.message ?? err), evt.id);
    }
  }
  return delivered;
}
