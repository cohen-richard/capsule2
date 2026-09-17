#!/usr/bin/env node
/**
 * Revenue model. Uses the same fee math as the gateway, so the affiliate line
 * is the contract's real 5%-of-0.75%, not a marketing number.
 *
 *   node scripts/revenue.js [merchants] [avgMonthlyVolumeUsd] [avgPlanUsd]
 */
import { affiliateRevenue } from '../src/qpay/fees.js';

const PLANS = { starter: 29, pro: 99, platform: 499 };

// Fixed monthly cost of running this, in USD.
const COSTS = { 'Vercel Pro (crons à la minute)': 20, 'Postgres': 15, 'Domaine + divers': 5 };
const FIXED_COST = Object.values(COSTS).reduce((a, b) => a + b, 0);

/** Affiliate share of volume, computed from the contract constants. */
const AFFILIATE_SHARE = Number(affiliateRevenue(1_000_000_000n)) / 1e9; // 0.000375

function model({ merchants, volumePerMerchant, planPrice }) {
  const subscription = merchants * planPrice;
  const volume = merchants * volumePerMerchant;
  const affiliate = volume * AFFILIATE_SHARE;
  return {
    merchants,
    volume,
    subscription,
    affiliate,
    gross: subscription + affiliate,
    net: subscription + affiliate - FIXED_COST,
  };
}

const usd = (n) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

const SCENARIOS = [
  { label: 'Pessimiste  (fin année 1)', merchants: 5, volumePerMerchant: 8_000, planPrice: PLANS.starter },
  { label: 'Réaliste    (fin année 1)', merchants: 25, volumePerMerchant: 25_000, planPrice: PLANS.pro },
  { label: 'Optimiste   (fin année 2)', merchants: 120, volumePerMerchant: 60_000, planPrice: PLANS.pro },
  { label: 'Plafond     (si QPay perce)', merchants: 400, volumePerMerchant: 120_000, planPrice: PLANS.pro },
];

const [, , m, v, p] = process.argv;
const rows = m
  ? [{ label: 'Custom', merchants: +m, volumePerMerchant: +v || 25_000, planPrice: +p || PLANS.pro }]
  : SCENARIOS;

console.log(`\nPart affiliation on-chain : ${(AFFILIATE_SHARE * 100).toFixed(4)} % du volume (5 % × 0,75 %)`);
console.log(`Coûts fixes               : ${usd(FIXED_COST)}/mois\n`);
console.log('Scénario                       Marchands   Volume/mois   Abonnements   Affiliation   NET/mois   NET/an');
console.log('-'.repeat(104));
for (const s of rows) {
  const r = model(s);
  console.log(
    s.label.padEnd(30) +
    String(r.merchants).padStart(9) +
    usd(r.volume).padStart(14) +
    usd(r.subscription).padStart(14) +
    usd(r.affiliate).padStart(14) +
    usd(r.net).padStart(11) +
    usd(r.net * 12).padStart(10),
  );
}
console.log('\nSeuil de rentabilité (couvrir les coûts fixes) : '
  + `${Math.ceil(FIXED_COST / PLANS.pro)} marchands Pro.`);
console.log('Remplacer un salaire de $5k/mois : '
  + `${Math.ceil((5000 + FIXED_COST) / (PLANS.pro + 25_000 * AFFILIATE_SHARE))} marchands Pro.\n`);
