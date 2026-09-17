import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { quote } from '../qpay/fees.js';
import { RECEIPT_RETENTION_EPOCHS } from '../qpay/constants.js';
import { enqueueWebhook } from './webhooks.js';

/**
 * A charge is the gateway's own record of an intended payment. The money never
 * touches us: QPayhub pushes the net straight to the seller. We only watch the
 * chain for the matching receipt and tell the merchant when it lands.
 *
 * pending -> settled -> consumed
 *         \-> expired (receipt pruned by the contract, never paid)
 */
export const CHARGE_STATUS = ['pending', 'settled', 'consumed', 'expired'];

export async function createMerchant(db, { name, sellerId, webhookUrl, affiliateId, plan, platform, platformShop, platformToken }) {
  const merchant = {
    id: `mch_${randomBytes(8).toString('hex')}`,
    name,
    seller_id: sellerId,
    api_key: `sk_${randomBytes(24).toString('hex')}`,
    webhook_url: webhookUrl ?? null,
    webhook_secret: `whsec_${randomBytes(24).toString('hex')}`,
    affiliate_id: affiliateId ?? process.env.QPAY_AFFILIATE_ID ?? null,
    plan: plan ?? 'starter',
    platform: platform ?? null,
    platform_shop: platformShop ?? null,
    platform_token: platformToken ?? null,
    created_at: Date.now(),
  };
  await db.run(
    `INSERT INTO merchants (id, name, seller_id, api_key, webhook_url,
       webhook_secret, affiliate_id, plan, platform, platform_shop,
       platform_token, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [merchant.id, merchant.name, merchant.seller_id, merchant.api_key,
      merchant.webhook_url, merchant.webhook_secret, merchant.affiliate_id,
      merchant.plan, merchant.platform, merchant.platform_shop,
      merchant.platform_token, merchant.created_at],
  );
  return merchant;
}

export async function merchantByApiKey(db, apiKey) {
  if (typeof apiKey !== 'string' || !apiKey.startsWith('sk_')) return null;
  // Compare in constant time against every key so a timing signal cannot
  // confirm a prefix. The key set is small; this stays cheap.
  const candidates = await db.all('SELECT * FROM merchants');
  const given = Buffer.from(apiKey);
  let found = null;
  for (const m of candidates) {
    const stored = Buffer.from(m.api_key);
    if (stored.length === given.length && timingSafeEqual(stored, given)) found = m;
  }
  return found;
}

/**
 * Open a charge and return everything the payer's wallet needs to call
 * QPayhub::Pay. The nonce makes the receipt key unique per attempt, so a
 * retried checkout never collides with the first one.
 */
export async function createCharge(db, chain, merchant, { amountQu, resourceId, payerId, metadata, ratePermille, hasAffiliate }) {
  const q = quote(amountQu, { ratePermille, hasAffiliate: hasAffiliate ?? !!merchant.affiliate_id });
  const nonce = BigInt(`0x${randomBytes(7).toString('hex')}`);
  const id = `ch_${randomUUID().replaceAll('-', '')}`;

  let receiptKey = null;
  if (payerId) {
    // Payer known up front (wallet-connected checkout): we can pin the receipt
    // key now and watch for exactly it. Otherwise the watcher resolves it once
    // the payer identifies itself.
    receiptKey = await chain.computeReceiptKey({
      payer: payerId, seller: merchant.seller_id, resourceId, nonce,
    });
  }

  const { epoch } = await chain.tickInfo();
  const row = {
    id,
    merchant_id: merchant.id,
    resource_id: String(resourceId),
    nonce: nonce.toString(),
    payer_id: payerId ?? null,
    receipt_key: receiptKey,
    amount_qu: q.gross.toString(),
    fee_qu: q.fee.toString(),
    net_qu: q.net.toString(),
    rate_permille: Number(q.ratePermille),
    status: 'pending',
    epoch,
    metadata: metadata ? JSON.stringify(metadata) : null,
    created_at: Date.now(),
    settled_at: null,
    consumed_at: null,
  };
  await db.run(
    `INSERT INTO charges (id, merchant_id, resource_id, nonce, payer_id, receipt_key,
       amount_qu, fee_qu, net_qu, rate_permille, status, epoch, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [row.id, row.merchant_id, row.resource_id, row.nonce, row.payer_id, row.receipt_key,
      row.amount_qu, row.fee_qu, row.net_qu, row.rate_permille, row.status, row.epoch,
      row.metadata, row.created_at],
  );
  return { ...row, quote: q };
}

export async function getCharge(db, id) {
  return db.get('SELECT * FROM charges WHERE id = ?', [id]);
}

/**
 * Reconcile one pending charge against the chain. Returns the new status.
 * Idempotent: replaying it on an already-settled charge is a no-op.
 */
export async function reconcile(db, chain, charge) {
  if (charge.status === 'consumed' || charge.status === 'expired') return charge.status;

  let key = charge.receipt_key;
  if (!key) {
    if (!charge.payer_id) return charge.status; // payer still unknown
    key = await chain.computeReceiptKey({
      payer: charge.payer_id,
      seller: (await db.get('SELECT seller_id FROM merchants WHERE id = ?',
        [charge.merchant_id])).seller_id,
      resourceId: charge.resource_id,
      nonce: BigInt(charge.nonce),
    });
    await db.run('UPDATE charges SET receipt_key = ? WHERE id = ?', [key, charge.id]);
    charge.receipt_key = key;
  }

  const receipt = await chain.getReceipt(key);
  const { epoch } = await chain.tickInfo();

  if (!receipt) {
    // The contract prunes receipts after RECEIPT_RETENTION_EPOCHS. Past that
    // window an absent receipt means "never paid", not "not yet".
    if (charge.status === 'pending' && epoch > charge.epoch + RECEIPT_RETENTION_EPOCHS) {
      await db.run("UPDATE charges SET status = 'expired' WHERE id = ?", [charge.id]);
      await enqueueWebhook(db, charge, 'charge.expired', { reason: 'receipt_window_elapsed' });
      return 'expired';
    }
    return charge.status;
  }

  if (receipt.amount < BigInt(charge.amount_qu)) {
    // Underpaid: the receipt exists but is not what we quoted. Flag it rather
    // than releasing the goods.
    await enqueueWebhook(db, charge, 'charge.underpaid', {
      expected: charge.amount_qu, received: receipt.amount.toString(),
    });
    return charge.status;
  }

  if (charge.status === 'pending') {
    await db.run(
      `UPDATE charges SET status = 'settled', settled_at = ?, fee_qu = ?, net_qu = ?
       WHERE id = ?`,
      [Date.now(), receipt.fee.toString(),
        (receipt.amount - receipt.fee).toString(), charge.id],
    );
    await enqueueWebhook(db, charge, 'charge.settled', {
      amountQu: receipt.amount.toString(),
      feeQu: receipt.fee.toString(),
      netQu: (receipt.amount - receipt.fee).toString(),
      receiptKey: key,
    });
    charge.status = 'settled';
  }

  if (receipt.consumed && charge.status === 'settled') {
    await db.run("UPDATE charges SET status = 'consumed', consumed_at = ? WHERE id = ?",
      [Date.now(), charge.id]);
    await enqueueWebhook(db, charge, 'charge.consumed', { receiptKey: key });
    return 'consumed';
  }
  return charge.status;
}

export async function pendingCharges(db, limit = 200) {
  return db.all(
    `SELECT * FROM charges WHERE status IN ('pending', 'settled')
     ORDER BY created_at LIMIT ?`,
    [limit],
  );
}
