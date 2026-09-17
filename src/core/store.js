/**
 * Storage adapter. Two drivers behind one async interface:
 *
 *   sqlite   — local dev and tests (node:sqlite, zero setup)
 *   postgres — Vercel / any serverless host, where there is no local disk
 *
 * Everything above this file is async and driver-agnostic. Queries are written
 * once, with `?` placeholders; the Postgres driver rewrites them to $1, $2…
 */

const SCHEMA_SQLITE = `
CREATE TABLE IF NOT EXISTS merchants (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  seller_id     TEXT NOT NULL,
  api_key       TEXT NOT NULL UNIQUE,
  webhook_url   TEXT,
  webhook_secret TEXT,
  affiliate_id  TEXT,
  plan          TEXT NOT NULL DEFAULT 'starter',
  platform      TEXT,
  platform_shop TEXT,
  platform_token TEXT,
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
  last_error  TEXT,
  seq         INTEGER
);
CREATE INDEX IF NOT EXISTS webhook_pending ON webhook_events(delivered_at, next_try_at);
`;

// Postgres: BIGINT for epoch-millis, and an explicit sequence for event order
// (SQLite leans on implicit rowid, which Postgres has no equivalent of).
const SCHEMA_PG = SCHEMA_SQLITE
  .replaceAll('INTEGER NOT NULL,', 'BIGINT NOT NULL,')
  .replaceAll('created_at   BIGINT NOT NULL', 'created_at   BIGINT NOT NULL')
  .replace('seq         INTEGER', 'seq         BIGSERIAL')
  .replaceAll('settled_at   INTEGER', 'settled_at   BIGINT')
  .replaceAll('consumed_at  INTEGER', 'consumed_at  BIGINT')
  .replaceAll('delivered_at INTEGER', 'delivered_at BIGINT')
  .replaceAll('next_try_at BIGINT NOT NULL', 'next_try_at BIGINT NOT NULL')
  .replaceAll('epoch        INTEGER', 'epoch        BIGINT')
  .replaceAll('attempts    BIGINT NOT NULL DEFAULT 0', 'attempts    INTEGER NOT NULL DEFAULT 0')
  .replaceAll('rate_permille BIGINT NOT NULL', 'rate_permille INTEGER NOT NULL');

class SqliteStore {
  constructor(db) { this.db = db; this.dialect = 'sqlite'; }
  async run(sql, params = []) { return this.db.prepare(sql).run(...params); }
  async get(sql, params = []) { return this.db.prepare(sql).get(...params) ?? null; }
  async all(sql, params = []) { return this.db.prepare(sql).all(...params); }
  async close() { this.db.close(); }
}

class PostgresStore {
  constructor(pool) { this.pool = pool; this.dialect = 'postgres'; }
  #sql(sql) {
    let i = 0;
    return sql.replace(/\?/g, () => `$${++i}`);
  }
  async run(sql, params = []) { await this.pool.query(this.#sql(sql), params); }
  async get(sql, params = []) {
    const r = await this.pool.query(this.#sql(sql), params);
    return r.rows[0] ?? null;
  }
  async all(sql, params = []) {
    const r = await this.pool.query(this.#sql(sql), params);
    return r.rows;
  }
  async close() { await this.pool.end(); }
}

let cached = null;

/**
 * On Vercel every invocation may be a cold start, so the pool is cached on the
 * module scope — warm invocations reuse it instead of opening a connection per
 * request and exhausting Postgres.
 */
export async function openStore(pathOrUrl = process.env.POSTGRES_URL ?? process.env.QPAY_DB ?? 'qpay.db') {
  if (cached && cached.key === pathOrUrl) return cached.store;

  let store;
  if (/^postgres(ql)?:\/\//.test(pathOrUrl)) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({
      connectionString: pathOrUrl,
      max: Number(process.env.PGPOOL_MAX ?? 3),
      idleTimeoutMillis: 10_000,
      ssl: pathOrUrl.includes('sslmode=disable') ? false : { rejectUnauthorized: false },
    });
    store = new PostgresStore(pool);
    await pool.query(SCHEMA_PG);
  } else {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(pathOrUrl);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec(SCHEMA_SQLITE);
    store = new SqliteStore(db);
  }

  if (pathOrUrl !== ':memory:') cached = { key: pathOrUrl, store };
  return store;
}
