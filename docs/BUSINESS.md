# Modèle de revenus

Deux sources de revenus qui se cumulent sur **le même effort d'acquisition** :
chaque marchand installé paie un abonnement *et* génère de l'affiliation.

## 1. Abonnement SaaS (revenu principal)

| Plan | Prix | Cible |
|---|---|---|
| Starter | 29 $/mois | produits numériques, un seul vendeur |
| Pro | 99 $/mois | webhooks + dashboard + multi-ressources |
| Platform | 499 $/mois | marketplace, sous-comptes, SLA |

C'est là que se trouve la marge. Le code est écrit, le coût marginal par
marchand est proche de zéro.

## 2. Affiliation on-chain (rente 12 mois)

Le contrat paie **5 % des frais** de chaque vendeur référé, pendant
52 epochs (~12 mois), **prélevés sur les frais du protocole** — donc gratuit
pour le marchand. Un vendeur enregistré via `affiliateRegistrarId` sous notre
identité produit :

```
5 % × 0,75 % = 0,0375 % du volume traité (3,75 points de base)
```

| Volume mensuel référé | Revenu affiliation |
|---|---|
| 1 M$ | ~375 $/mois |
| 10 M$ | ~3 750 $/mois |
| 50 M$ | ~18 750 $/mois |

`GET /v1/affiliate/earnings` calcule ça sur le volume réellement réglé.

**À être honnête** : le contrat vient d'être mergé, le volume réel est
probablement proche de zéro aujourd'hui. L'affiliation seule ne nourrit
personne à court terme — c'est un multiplicateur sur le SaaS, pas un plan A.

## Économie unitaire

Un marchand Pro à 99 $/mois qui traite 50 k$/mois :
- abonnement : 99 $
- affiliation : 50 000 × 0,0375 % ≈ 19 $
- **≈ 118 $/mois par marchand**, coût d'infra négligeable

Seuil de rentabilité d'un dev à temps plein (~5 k$/mois) : **~45 marchands**.

## Argument de vente

0,75 % contre 2,9 % + 0,30 $ : sur 1 000 $ de volume, 7,50 $ contre 29,30 $.
Un marchand à 50 k$/mois économise **~1 075 $/mois** de frais et paie 99 $.
L'endpoint public `/v1/quote` renvoie les deux chiffres côte à côte — c'est
littéralement le pitch, calculable par le prospect lui-même.

S'ajoutent : pas de chargeback (le reçu est définitif), règlement dans la même
transaction au lieu de 2 à 7 jours.

## Ce qui n'est pas encore fait

Par ordre de valeur commerciale :

1. **Plugin WooCommerce** — le canal d'acquisition le plus court vers un
   client payant. L'API est prête, il reste la couche PHP.
2. **Dashboard marchand** — ventes, frais, export comptable/TVA.
3. **Facturation des abonnements** (le SaaS doit lui-même encaisser).
4. **Keeper d'oracle** — `SubscribeToPriceFeed` est permissionless ; si le
   prix dépasse ~20 min il est stale et les checkouts convertis en fiat
   cassent. Un service de renouvellement garanti est vendable en add-on.

## Contraintes réglementaires

Le design non-custodial est un choix, pas un hasard : les fonds ne transitent
jamais par la passerelle, donc pas d'agrément PSP requis pour ce périmètre.
Ajouter une conversion QUBIC↔EUR ferait basculer le produit sous MiCA/PSP en
UE — à traiter comme un produit séparé, avec conseil juridique.

## Risques

- **Volume proche de zéro** au lancement — le contrat est neuf.
- **Un SDK officiel Qubic** rendrait la couche technique commodity ; la
  défense est alors le plugin, le dashboard et la relation marchand.
- **Volatilité du QUBIC** : sans off-ramp, le marchand porte le risque de
  change. C'est le frein n°1 à l'adoption, et l'add-on le plus demandé.
- **Minimum de 100 QU par paiement** : pas de micro-transactions sous ce seuil.
