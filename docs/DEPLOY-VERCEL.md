# Déploiement Vercel

## Pourquoi il a fallu adapter le code

Vercel est serverless. Deux choses du MVP initial ne pouvaient pas y tourner :

- **SQLite** écrit sur disque local ; il n'y en a pas, et chaque invocation peut
  être un cold start. → adaptateur de stockage avec un driver Postgres.
- **Le watcher** était une boucle infinie ; une fonction serverless est tuée au
  bout de quelques secondes. → un cron Vercel déclenche une passe bornée.

Les deux drivers vivent derrière la même interface async : `npm test` tourne
toujours en SQLite en mémoire, sans Postgres, sans réseau.

## Mise en route

```bash
npm i -g vercel && vercel link
vercel postgres create qpay      # ou n'importe quel Neon/Supabase
```

Variables d'environnement (`vercel env add`) :

| Variable | Rôle |
|---|---|
| `POSTGRES_URL` | fourni par Vercel Postgres ; bascule le driver automatiquement |
| `CRON_SECRET` | Vercel le signe dans l'en-tête `authorization` du cron |
| `QPAY_ADMIN_KEY` | protège `POST /v1/merchants` |
| `QUBIC_RPC_URL` | défaut `https://rpc.qubic.org` |
| `QPAY_CONTRACT_INDEX` | index du contrat QPayhub déployé |
| `QPAY_INPUT_TYPES` | override JSON des ordinaux de fonctions |
| `SHOPIFY_API_SECRET` | vérification HMAC des webhooks Shopify |

```bash
vercel deploy --prod
```

Le schéma se crée tout seul au premier appel (`CREATE TABLE IF NOT EXISTS`).

## Routage

| Fichier | Rôle |
|---|---|
| `api/[...path].js` | toute l'API REST (catch-all vers le routeur partagé) |
| `api/cron/reconcile.js` | une passe de réconciliation + envoi des webhooks |
| `api/shopify/webhook.js` | `orders/create`, HMAC vérifié sur les octets bruts |

Le routeur est le **même code** qu'en local : `createHandler()` est partagé
entre `node:http` et Vercel. Pas de seconde implémentation à maintenir.

## ⚠️ Le piège du plan Hobby

**Sur le plan Hobby, les crons Vercel ne tournent qu'une fois par jour.** Le
`* * * * *` de `vercel.json` sera silencieusement ramené à une exécution
quotidienne — les paiements mettraient jusqu'à 24 h à être confirmés, ce qui
tue le produit.

Trois options :

1. **Vercel Pro, 20 $/mois** — crons à la minute. C'est la ligne de coût à
   assumer dès le premier client payant.
2. **Cron externe gratuit** (cron-job.org, GitHub Actions, QStash) qui appelle
   `/api/cron/reconcile` avec le `CRON_SECRET`. Fonctionne sur Hobby.
3. **Réconciliation à la lecture** — déjà en place : `GET /v1/charges/:id`
   réconcilie à chaque appel. Si le marchand poll, ça suffit sans cron du tout.

## Points d'attention serverless

- **Pool Postgres** mis en cache au niveau module, `max: 3`. Sans ça, chaque
  invocation ouvre une connexion et Postgres sature.
- **Corps de requête** : Vercel parse le JSON avant le handler ; `readJson`
  lit `req.body` en priorité, sinon il attendrait un flux déjà consommé.
- **Webhook Shopify** : `bodyParser: false`, l'HMAC porte sur les octets bruts.
- **Budget d'exécution** : `tick()` prend une deadline (45 s par défaut,
  `maxDuration` 60 s) et s'arrête proprement ; la passe suivante reprend. La
  réconciliation est idempotente, un cron manqué ne coûte rien.
