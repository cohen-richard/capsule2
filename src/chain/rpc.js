import { CONTRACT_INDEX, INPUT_TYPE } from '../qpay/constants.js';

/**
 * Thin client over the public Qubic RPC.
 *
 * ADAPTER BOUNDARY: endpoint paths and the querySmartContract envelope are the
 * only assumptions this gateway makes about the node API. If Qubic changes its
 * RPC, this file is the single place to fix. Everything above it is tested
 * against MockChain and does not care.
 */
export class QubicRpc {
  constructor({
    baseUrl = process.env.QUBIC_RPC_URL ?? 'https://rpc.qubic.org',
    contractIndex = CONTRACT_INDEX,
    fetchImpl = globalThis.fetch,
    timeoutMs = 10_000,
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.contractIndex = contractIndex;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async #request(path, init) {
    const res = await this.fetch(`${this.baseUrl}${path}`, {
      ...init,
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { 'content-type': 'application/json', ...init?.headers },
    });
    if (!res.ok) {
      throw new Error(`qubic rpc ${path} -> ${res.status} ${await res.text()}`);
    }
    return res.json();
  }

  /** Current tick — used to age receipts and detect a stale oracle price. */
  async tickInfo() {
    const body = await this.#request('/v1/tick-info', { method: 'GET' });
    const t = body.tickInfo ?? body;
    return { tick: Number(t.tick), epoch: Number(t.epoch) };
  }

  /** Call a read-only contract function. `input` is raw bytes. */
  async query(inputType, input = new Uint8Array()) {
    const body = await this.#request('/v1/querySmartContract', {
      method: 'POST',
      body: JSON.stringify({
        contractIndex: this.contractIndex,
        inputType,
        inputSize: input.length,
        requestData: Buffer.from(input).toString('base64'),
      }),
    });
    return Buffer.from(body.responseData ?? '', 'base64');
  }

  async computeReceiptKey({ payer, seller, resourceId, nonce }) {
    const out = await this.query(
      INPUT_TYPE.COMPUTE_RECEIPT_KEY,
      encodeReceiptKeyInput({ payer, seller, resourceId, nonce }),
    );
    return out.toString('hex');
  }

  async getReceipt(receiptKey) {
    const out = await this.query(
      INPUT_TYPE.GET_RECEIPT,
      Buffer.from(receiptKey, 'hex'),
    );
    return decodeReceipt(out);
  }

  async getQuUsdPrice() {
    const out = await this.query(INPUT_TYPE.GET_QU_USD_PRICE);
    if (out.length < 9) return { price: 0n, stale: true };
    return { price: out.readBigUInt64LE(0), stale: out.readUInt8(8) !== 0 };
  }
}

/** A Qubic identity is 60 uppercase letters; the contract takes 32 raw bytes. */
export function encodeIdentity(id) {
  if (typeof id !== 'string' || !/^[A-Z]{60}$/.test(id)) {
    throw new TypeError(`invalid qubic identity: ${id}`);
  }
  // The gateway never needs to derive the public key itself: identities are
  // passed through to the node, which does the decoding. We keep the raw form.
  return Buffer.from(id, 'ascii');
}

export function encodeReceiptKeyInput({ payer, seller, resourceId, nonce }) {
  const buf = Buffer.alloc(60 + 60 + 32 + 8);
  encodeIdentity(payer).copy(buf, 0);
  encodeIdentity(seller).copy(buf, 60);
  Buffer.from(String(resourceId), 'utf8').copy(buf, 120, 0, 32);
  buf.writeBigUInt64LE(BigInt(nonce), 152);
  return buf;
}

/** Receipt layout: amount, fee, epoch, tick, consumed flag. */
export function decodeReceipt(buf) {
  if (!buf || buf.length < 29) return null;
  const amount = buf.readBigUInt64LE(0);
  if (amount === 0n) return null; // absent receipt reads back zeroed
  return {
    amount,
    fee: buf.readBigUInt64LE(8),
    epoch: buf.readUInt32LE(16),
    tick: buf.readBigUInt64LE(20),
    consumed: buf.readUInt8(28) !== 0,
  };
}
