# qpay-gateway

Merchant payment gateway built on **QPayhub**, the Qubic payment smart contract
([qubic/core#977](https://github.com/qubic/core/pull/977), merged 2026-09-08).

QPayhub does the hard part: it takes a payment, keeps a 0.75% protocol fee and
pushes the net straight to the seller in the same transaction — never holding
custody — then records a single-use receipt. What it does not do is anything a
merchant actually needs day to day: no webhooks, no order tracking, no
dashboard, no API key. That gap is this project.

**Funds never touch this gateway.** It watches the chain and reports. That is
deliberate: it keeps the product out of money-transmission territory.

## Why a merchant would switch

| | QPay | Stripe |
|---|---|---|
| Fee | 0.75% (0.25% with an operator promo) | 2.9% + $0.30 |
| On a $1,000 sale | $7.50 | $29.30 |
| Chargebacks | impossible (receipt is final) | yes |
| Payout delay | same transaction | 2–7 days |

## Run it

```bash
npm install
npm test                       # 19 tests, no Qubic node and no Postgres needed
QPAY_ADMIN_KEY=… npm start     # API on :8787
npm run watcher                # chain reconciliation + webhook delivery
npm run revenue                # revenue model, from the contract's own math
```

Node 22.5+. One runtime dependency (`pg`), and only when deployed on Postgres —
local dev and the whole test suite run on `node:sqlite`.

## API

```bash
# Quote a payment (public — this is the sales pitch endpoint)
curl -XPOST localhost:8787/v1/quote -d '{"amountQu":1000000,"quPerUsd":1000000}'

# Onboard a merchant (admin)
curl -XPOST localhost:8787/v1/merchants -H "x-admin-key: $QPAY_ADMIN_KEY" \
  -d '{"name":"Acme","sellerId":"AAA…(60 chars)","webhookUrl":"https://acme.test/hook"}'

# Open a charge; hand payInstruction to the payer's wallet
curl -XPOST localhost:8787/v1/charges -H "authorization: Bearer sk_…" \
  -d '{"amountQu":1000000,"resourceId":"ebook-42","payerId":"BBB…"}'

curl localhost:8787/v1/charges/ch_…        -H "authorization: Bearer sk_…"
curl localhost:8787/v1/affiliate/earnings  -H "authorization: Bearer sk_…"
```

Charge lifecycle: `pending → settled → consumed`, or `pending → expired` once
the contract's 2-epoch receipt window elapses unpaid.

## Webhooks

`charge.settled`, `charge.consumed`, `charge.expired`, `charge.underpaid`.
Signed `t=<ms>,v1=<hmac-sha256>` over `"<t>.<body>"` in a `qpay-signature`
header — the Stripe scheme, so merchants can reuse verification code they
already have. Retries up to 8 times with exponential backoff (5s → 6h).

```js
import { verify } from './src/core/webhooks.js';
verify(process.env.WHSEC, rawBody, req.headers['qpay-signature']);
```

## Deploy

**Vercel** (serverless: Postgres instead of SQLite, cron instead of the
watcher loop) — see [docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md).

```bash
vercel postgres create qpay
vercel env add CRON_SECRET QPAY_ADMIN_KEY QPAY_CONTRACT_INDEX
vercel deploy --prod
```

The router is shared: `createHandler()` backs both `node:http` and the Vercel
functions, so there is no second implementation to keep in sync.

⚠️ Vercel **Hobby caps crons at once per day**, which would delay payment
confirmation by up to 24h. Vercel Pro ($20/mo), an external cron hitting
`/api/cron/reconcile`, or polling `GET /v1/charges/:id` (which reconciles
on read) are the three ways out.

## Shopify

`orders/create` → open a charge → buyer pays → receipt settles → the order is
marked paid through the Admin API.

**Scope limit, stated up front:** Shopify's native checkout only accepts a
third-party payment method from an approved Payments App Provider — an
application and review, not something an app can shortcut. This integrates as a
**manual/offsite payment method**, so the buyer pays outside Shopify's
checkout. That is a real UX step; budget for it before pitching merchants.

Webhook HMAC is verified over the raw bytes (`bodyParser: false`), duplicate
deliveries never open a second charge, and a stale oracle price refuses to
quote rather than guessing.

## Layout

```
src/qpay/constants.js  contract economics, mirrored for client-side quoting
src/qpay/fees.js       fee math (integer, truncating — matches the contract)
src/chain/rpc.js       Qubic RPC adapter — the ONLY file that knows the node API
src/chain/mock.js      in-memory chain for tests
src/core/charges.js    charge lifecycle and reconciliation
src/core/webhooks.js   HMAC signing, queue, backoff
src/core/store.js      async storage adapter: sqlite (dev) | postgres (prod)
src/platforms/shopify.js  order -> charge -> mark paid
src/server.js          HTTP router, shared by node:http and Vercel
src/watcher.js         reconciliation pass (loop locally, cron on Vercel)
api/                   Vercel functions
scripts/revenue.js     revenue model
```

## Before going live — must verify

Two things were written against the contract source without a live node to
check them. Both are isolated in `src/chain/rpc.js` and `src/qpay/constants.js`:

1. **`INPUT_TYPE` ordinals** must match the `REGISTER_USER_FUNCTION` order in
   `QPayhub.h`. Override with `QPAY_INPUT_TYPES='{"GET_RECEIPT":1,…}`, do not
   edit the file.
2. **Receipt struct layout** in `decodeReceipt` — field order and widths.
3. `QPAY_CONTRACT_INDEX` for the target network.

Also unimplemented on purpose: the gateway never builds or signs a `Pay`
transaction. The payer's wallet does, from `payInstruction`. Adding signing
here would mean holding keys, which is the thing this design avoids.

## Money

[docs/REVENUS.md](docs/REVENUS.md) — three scenarios, costs subtracted, run
`npm run revenue` to change the assumptions. Short version: profitable from the
first Pro merchant, ~47 of them to replace a $5k/mo salary, and the affiliate
line is under 20% of revenue even at scale — the business is the subscription.

[docs/BUSINESS.md](docs/BUSINESS.md) — positioning and regulatory scope.
