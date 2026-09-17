/**
 * In-memory stand-in for QubicRpc so the gateway, the watcher and the webhook
 * pipeline can be tested end to end without a node.
 */
export class MockChain {
  constructor({ tick = 1000, epoch = 180 } = {}) {
    this.state = { tick, epoch };
    this.receipts = new Map();
    this.price = { price: 2_000_000n, stale: false };
  }

  async tickInfo() {
    return { ...this.state };
  }

  async getQuUsdPrice() {
    return this.price;
  }

  async computeReceiptKey({ payer, seller, resourceId, nonce }) {
    return Buffer.from(`${payer}|${seller}|${resourceId}|${nonce}`)
      .toString('hex')
      .slice(0, 64)
      .padEnd(64, '0');
  }

  async getReceipt(key) {
    return this.receipts.get(key) ?? null;
  }

  /** Test helper: simulate a payer calling Pay. */
  settle(key, { amount, fee, consumed = false }) {
    this.receipts.set(key, {
      amount: BigInt(amount),
      fee: BigInt(fee),
      epoch: this.state.epoch,
      tick: BigInt(this.state.tick),
      consumed,
    });
  }
}
