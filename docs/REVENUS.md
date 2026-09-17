# Tu gagnerais combien ?

Chiffres calculables : `npm run revenue` (ou `node scripts/revenue.js 50 30000 99`
pour tes propres hypothèses). La part affiliation vient du calcul réel du
contrat, pas d'une estimation.

## Les deux sources, sur le même effort d'acquisition

**1. Abonnement SaaS** — Starter 29 $ / Pro 99 $ / Platform 499 $ par mois.
C'est la vraie marge. Coût marginal par marchand ≈ 0.

**2. Affiliation on-chain** — 5 % des frais du vendeur référé, pendant
52 epochs (~12 mois), prélevés sur les frais du protocole, donc **gratuit pour
le marchand**. Soit `5 % × 0,75 % = 0,0375 % du volume` (3,75 points de base).

## Scénarios

Coûts fixes : 40 $/mois (Vercel Pro 20 $ + Postgres 15 $ + domaine 5 $).

| Scénario | Marchands | Volume/mois | Abonnements | Affiliation | **NET/mois** | **NET/an** |
|---|---|---|---|---|---|---|
| Pessimiste (fin année 1) | 5 | 40 k$ | 145 $ | 15 $ | **120 $** | 1 440 $ |
| Réaliste (fin année 1) | 25 | 625 k$ | 2 475 $ | 234 $ | **2 669 $** | 32 033 $ |
| Optimiste (fin année 2) | 120 | 7,2 M$ | 11 880 $ | 2 700 $ | **14 540 $** | 174 480 $ |
| Plafond (si QPay perce) | 400 | 48 M$ | 39 600 $ | 18 000 $ | **57 560 $** | 690 720 $ |

- **Rentable dès le 1er marchand Pro** (99 $ > 40 $ de coûts).
- **Remplacer un salaire de 5 000 $/mois : ~47 marchands Pro.**

## Ce que ces chiffres supposent — et le risque réel

Regarde la colonne affiliation : même dans le scénario optimiste elle pèse
**moins de 20 %** du revenu. C'est délibéré. 3,75 points de base, c'est très
peu ; il faut des dizaines de millions de volume pour que ça compte. **Le
business, c'est l'abonnement.** L'affiliation est un bonus qui tombe tout seul.

Le risque n°1 n'est pas technique, il est commercial : **QPayhub vient d'être
mergé (8 sept. 2026), le volume réel est probablement proche de zéro.** Tu ne
vends pas « des frais moins chers » à un marchand qui a déjà des clients
payants en carte — tu vends à des marchands qui ont *déjà* des clients en
crypto, ou qui veulent y aller. Ce marché est étroit aujourd'hui.

Ordre de grandeur honnête : **le scénario pessimiste est le plus probable pour
les 6 premiers mois.** Les 25 marchands du scénario réaliste supposent une
acquisition active, pas un lancement passif.

## Coûts réels

| Poste | Mensuel |
|---|---|
| Vercel Pro (obligatoire : crons à la minute) | 20 $ |
| Postgres (Neon/Supabase/Vercel) | 0–20 $ |
| Domaine | ~2 $ |
| **Total** | **~40 $** |

Pas de frais de transaction à payer : le contrat prélève ses 0,75 % côté chaîne,
la passerelle ne touche jamais l'argent.

## L'argument de vente, chiffré

0,75 % contre 2,9 % + 0,30 $. Un marchand à 50 k$/mois :

| | Stripe | QPay |
|---|---|---|
| Frais mensuels | ~1 525 $ | 375 $ |
| Abonnement passerelle | 0 $ | 99 $ |
| **Total** | **1 525 $** | **474 $** |

**Il économise ~1 050 $/mois et t'en paie 99.** L'endpoint public
`POST /v1/quote` renvoie les deux chiffres côte à côte : le prospect fait le
calcul lui-même, c'est le meilleur argumentaire possible.

S'ajoutent, sans coût pour toi : pas de chargeback (le reçu on-chain est
définitif) et règlement dans la même transaction au lieu de 2 à 7 jours.

## Ce qui déciderait vraiment du résultat

1. **Le plugin Shopify/Woo** — le canal d'acquisition. Sans lui, chaque
   marchand est une intégration sur mesure et tu plafonnes à 5.
2. **L'off-ramp QUBIC→EUR** — le frein n°1 des marchands est la volatilité,
   pas les frais. C'est l'add-on le plus demandé (et celui qui déclenche MiCA :
   produit séparé, conseil juridique obligatoire).
3. **Être le partenaire d'onboarding officiel** auprès de l'équipe Qubic. À ce
   moment-là l'affiliation change d'échelle, parce que le volume passe par toi
   par défaut.
