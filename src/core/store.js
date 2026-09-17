import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS merchants (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  seller_id     TEXT NOT NULL,
  api_key       TEXT NOT NULL UNIQUE,
  webhook_url   TEXT,
  webhook_secret TEXT,
  affiliate_id  TEXT,
  plan          TEXT NOT NULL DEFAULT 'starter',
  created_at    INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS charges (
  id           TEXT PRIMARY KEY,
  merchant_id  TEXT NOT NULL REFERENCES merchants(id),
  resource_id  TEXT NOT NULL,
  nonce        TEXT NOT NULL,
  payer_id     TEXT,
  receipt_key  TEXT,
  amount_qu    TEXT NOT NULL,
  fee_qu       TEXT,
  net_qu       TEXT,
  rate_permille INTEGER NOT NULL,
  status       TEXT NOT NULL,
  epoch        INTEGER,
  metadata     TEXT,
  created_at   INTEGER NOT NULL,
  settled_at   INTEGER,
  consumed_at  INTEGER
);
CREATE INDEX IF NOT EXISTS charges_open ON charges(status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS charges_receipt ON charges(receipt_key)
  WHERE receipt_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS webhook_events (
  id          TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  charge_id   TEXT NOT NULL,
  type        TEXT NOT NULL,
  payload     TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  next_try_at INTEGER NOT NULL,
  delivered_at INTEGER,
  last_error  TEXT
);
CREATE INDEX IF NOT EXISTS webhook_pending ON webhook_events(delivered_at, next_try_at);
`;

export function openStore(path = process.env.QPAY_DB ?? 'qpay.db') {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}
