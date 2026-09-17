import { createHandler } from '../src/server.js';
import { openStore } from '../src/core/store.js';
import { QubicRpc } from '../src/chain/rpc.js';

// Cached across warm invocations: a fresh pool per request would exhaust
// Postgres connections under any real traffic.
let handler;

export default async function vercelHandler(req, res) {
  handler ??= createHandler({ db: await openStore(), chain: new QubicRpc() });
  return handler(req, res);
}
