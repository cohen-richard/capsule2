import { createServer } from 'node:http';
import { openStore } from './core/store.js';
import { QubicRpc } from './chain/rpc.js';
import {
  createCharge, createMerchant, getCharge, merchantByApiKey, reconcile,
} from './core/charges.js';
import { affiliateRevenue, quote, stripeEquivalentFee } from './qpay/fees.js';
import { AFFILIATE_TERM_EPOCHS, FEE_RATE_PERMILLE } from './qpay/constants.js';

const json = (res, code, body) => {
  const out = JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(out);
};

async function readJson(req, limit = 64 * 1024) {
  // Vercel's Node runtime parses the body before the handler runs, leaving an
  // already-consumed stream. Iterating it there would hang forever.
  if (req.body !== undefined && req.body !== null) {
    return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('payload too large');
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}

export function createHandler({ db, chain = new QubicRpc() } = {}) {
  const routes = [];
  const route = (method, pattern, handler) =>
    routes.push({ method, pattern, handler });

  route('GET', /^\/health$/, async () => ({ code: 200, body: { ok: true } }));

  // Public quote — the merchant-facing savings pitch, no auth needed.
  route('POST', /^\/v1\/quote$/, async (_m, req) => {
    const { amountQu, ratePermille, hasAffiliate, quPerUsd } = await readJson(req);
    const q = quote(amountQu, { ratePermille, hasAffiliate });
    return {
      code: 200,
      body: {
        ...q,
        cardProcessorFeeQu: stripeEquivalentFee(q.gross, quPerUsd),
        affiliateTermEpochs: AFFILIATE_TERM_EPOCHS,
      },
    };
  });

  route('POST', /^\/v1\/merchants$/, async (_m, req) => {
    // Admin-only: onboarding a paying merchant.
    if (req.headers['x-admin-key'] !== process.env.QPAY_ADMIN_KEY
        || !process.env.QPAY_ADMIN_KEY) {
      return { code: 401, body: { error: 'admin key required' } };
    }
    const body = await readJson(req);
    if (!body.name || !body.sellerId) {
      return { code: 400, body: { error: 'name and sellerId are required' } };
    }
    return { code: 201, body: await createMerchant(db, body) };
  });

  route('POST', /^\/v1\/charges$/, async (_m, req, merchant) => {
    const body = await readJson(req);
    if (!body.amountQu || !body.resourceId) {
      return { code: 400, body: { error: 'amountQu and resourceId are required' } };
    }
    const charge = await createCharge(db, chain, merchant, body);
    return {
      code: 201,
      body: {
        ...charge,
        // Everything the payer's wallet needs to call QPayhub::Pay itself.
        payInstruction: {
          sellerId: merchant.seller_id,
          resourceId: charge.resource_id,
          nonce: charge.nonce,
          amountQu: charge.amount_qu,
        },
      },
    };
  });

  route('GET', /^\/v1\/charges\/([\w]+)$/, async (m, _req, merchant) => {
    const charge = await getCharge(db, m[1]);
    if (!charge || charge.merchant_id !== merchant.id) {
      return { code: 404, body: { error: 'no such charge' } };
    }
    await reconcile(db, chain, charge);
    return { code: 200, body: await getCharge(db, m[1]) };
  });

  // Attach the payer once the wallet connects, then check immediately.
  route('POST', /^\/v1\/charges\/([\w]+)\/payer$/, async (m, req, merchant) => {
    const { payerId } = await readJson(req);
    const charge = await getCharge(db, m[1]);
    if (!charge || charge.merchant_id !== merchant.id) {
      return { code: 404, body: { error: 'no such charge' } };
    }
    await db.run('UPDATE charges SET payer_id = ? WHERE id = ?', [payerId, charge.id]);
    charge.payer_id = payerId;
    await reconcile(db, chain, charge);
    return { code: 200, body: await getCharge(db, m[1]) };
  });

  // Revenue the affiliate link has earned, straight from settled volume.
  route('GET', /^\/v1\/affiliate\/earnings$/, async (_m, _req, merchant) => {
    const row = await db.get(
      `SELECT COALESCE(SUM(CAST(amount_qu AS BIGINT)), 0) AS volume, COUNT(*) AS n
       FROM charges WHERE merchant_id = ? AND status IN ('settled', 'consumed')`,
      [merchant.id],
    );
    return {
      code: 200,
      body: {
        settledCharges: row.n,
        volumeQu: String(row.volume),
        affiliateEarningsQu: affiliateRevenue(row.volume, FEE_RATE_PERMILLE).toString(),
        termEpochs: AFFILIATE_TERM_EPOCHS,
      },
    };
  });

  const AUTH_FREE = new Set(['/health', '/v1/quote', '/v1/merchants']);

  return async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const hit = routes.find(
        (r) => r.method === req.method && r.pattern.test(url.pathname),
      );
      if (!hit) return json(res, 404, { error: 'not found' });

      let merchant = null;
      if (!AUTH_FREE.has(url.pathname)) {
        const auth = req.headers.authorization ?? '';
        merchant = await merchantByApiKey(db, auth.replace(/^Bearer\s+/i, ''));
        if (!merchant) return json(res, 401, { error: 'invalid api key' });
      }
      const { code, body } = await hit.handler(
        url.pathname.match(hit.pattern), req, merchant,
      );
      return json(res, code, body);
    } catch (err) {
      return json(res, 400, { error: String(err.message ?? err) });
    }
  };
}

/** Node server wrapper — used by `npm start` and by the tests. */
export function createApp(opts = {}) {
  return createServer(createHandler(opts));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 8787);
  const db = await openStore();
  createApp({ db }).listen(port, () => console.log(`qpay-gateway on :${port}`));
}
