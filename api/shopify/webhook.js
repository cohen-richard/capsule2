import { openStore } from '../../src/core/store.js';
import { QubicRpc } from '../../src/chain/rpc.js';
import { handleOrderCreated, verifyShopifyWebhook } from '../../src/platforms/shopify.js';

// The HMAC covers the RAW bytes, so Vercel's JSON parsing must be off here.
export const config = { api: { bodyParser: false } };

async function rawBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const raw = await rawBody(req);
  if (!verifyShopifyWebhook(
    process.env.SHOPIFY_API_SECRET, raw, req.headers['x-shopify-hmac-sha256'],
  )) {
    return res.status(401).json({ error: 'bad signature' });
  }

  const db = await openStore();
  const shop = req.headers['x-shopify-shop-domain'];
  const merchant = await db.get(
    "SELECT * FROM merchants WHERE platform = 'shopify' AND platform_shop = ?", [shop],
  );
  if (!merchant) return res.status(404).json({ error: `shop not onboarded: ${shop}` });

  const topic = req.headers['x-shopify-topic'];
  if (topic !== 'orders/create') return res.status(200).json({ ignored: topic });

  const out = await handleOrderCreated(db, new QubicRpc(), merchant, JSON.parse(raw));
  return res.status(200).json(out);
}
