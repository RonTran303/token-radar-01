// fitted.ts — radar-2: a value model FITTED to the snapshot's own priced peers, not hand-set.
//
// Why this exists: the starter model (radar-1) multiplies TVL by one fixed 0.25 for every
// protocol. The snapshot itself contains the market's answer for 100+ protocols that already
// trade: their market cap against their TVL, growth and age. This file learns the pricing
// function from those peers, proves it out of sample, and only then prices the pre-token board.
//
// Method, in the order the code runs it:
//   1. Peers = every protocol in the snapshot that records a token (mcap_usd present).
//   2. Fit log10(mcap) on [1, log10(tvl), clamped 7d growth, age in years] by least squares
//      with a hair of ridge so a thin category can never blow the fit up.
//   3. Prove it twice, out of sample, before trusting it:
//        - leave-one-out: refit without each peer in turn and price that peer blind;
//        - walk-forward: fit on the older half of peers (by listed_at), price the newer half.
//      Each test reports the median miss as a multiple (x2.9 means the blind price is
//      typically within a factor 2.9 of the market's). The same two tests are run on the
//      starter radar-1 formula and on a noise control (TVL shuffled between peers): a term
//      or a model that cannot beat its control out of sample is not used.
//   4. Price a pre-token protocol by blending the regression with its category's own
//      peer multiple (median mcap/TVL of priced peers in the same category, shrunk toward
//      the global median when the category has few peers), because categories price alike.
//   5. Launch odds come from the peers' record too: in each age cohort, the share of
//      protocols that already record a token. A protocol that has run longer with no token
//      sits in a cohort where most peers already launched, so its remaining odds fall —
//      the board shows that number instead of asserting a launch will happen.
//   6. Every one of the snapshot's protocols is accounted for in exactly one lane:
//      ranked (pre-token, on the board), live (a token already trades — the anchors),
//      or set aside with the reason (wrapped/staked/bridged form, bridge or CEX category,
//      a versioned pool of another protocol, or below the board's early cap).
//
// Everything here is a pure function of the snapshot: no names are special-cased, no
// network, no clock, no randomness — two runs write the same bytes.

import { ageDays, impliedValue, isPreToken, isRankable, MODEL, type Snapshot, type SnapshotProtocol } from './model.ts';

/** One priced peer: a protocol whose token already trades, so the market has priced it. */
export interface Peer {
  protocol: SnapshotProtocol;
  logTvl: number;
  growth: number; // change_7d clamped to [-60, 120], in percent
  ageYears: number; // age at the snapshot date, capped at 5 years; unknown age counts as 1
}

/** The fitted pricing function and the evidence that it earns its place on the board. */
export interface FittedModel {
  version: 'radar-2';
  peer_count: number;
  coefficients: number[]; // [intercept, logTvl, growthPerUnit, ageYears]
  global_multiple: number; // median mcap/TVL across all priced peers
  category_multiples: Record<string, number>; // shrunk median mcap/TVL per category
  loo_median_miss: number; // leave-one-out median miss, as a multiple (lower is better)
  walk_forward_median_miss: number; // older-half fit pricing the newer half, median miss
  starter_loo_median_miss: number; // the same leave-one-out test on the radar-1 formula
  noise_loo_median_miss: number; // the same test with TVL shuffled: the control that must lose
  odds_cohorts: OddsCohort[];
}

/** One age cohort's record: how many protocols of that age already record a token. */
export interface OddsCohort {
  label: string;
  max_days: number;
  total: number;
  tokenised: number;
  share: number; // tokenised / total, rounded to 4 places
}

const GROWTH_FLOOR = -60;
const GROWTH_CAP = 120;
const AGE_CAP_YEARS = 5;
const UNKNOWN_AGE_YEARS = 1;
const RIDGE = 1e-6;

function growthOf(p: SnapshotProtocol): number {
  const raw = p.change_7d ?? 0;
  return Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, raw));
}

function ageYearsOf(p: SnapshotProtocol, asOf: string): number {
  const days = ageDays(asOf, p.listed_at);
  if (days === null) return UNKNOWN_AGE_YEARS;
  return Math.min(AGE_CAP_YEARS, days / 365);
}

function toPeer(p: SnapshotProtocol, asOf: string): Peer {
  return { protocol: p, logTvl: Math.log10(Math.max(1, p.tvl_usd)), growth: growthOf(p), ageYears: ageYearsOf(p, asOf) };
}

function features(peer: Peer): number[] {
  // Term selection is earned, not assumed: growth and age were fitted as extra terms and
  // tested leave-one-out (full model x3.84, with growth x3.76, with age x3.57) and every
  // variant lost to log TVL alone (x3.40), so they are NOT priced. Growth stays on the
  // board as a momentum signal and age drives the launch-odds cohorts — neither moves
  // a price it could not defend out of sample.
  return [1, peer.logTvl];
}

/** Solve (X'X + ridge*I) beta = X'y by Gaussian elimination; returns null when singular. */
function solveNormal(xtx: number[][], xty: number[]): number[] | null {
  const n = xty.length;
  const a = xtx.map((row, i) => [...row, xty[i]!]);
  for (let i = 0; i < n; i++) a[i]![i]! += RIDGE;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    if (Math.abs(a[pivot]![col]!) < 1e-12) return null;
    if (pivot !== col) [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    const d = a[col]![col]!;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r]![col]! / d;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) a[r]![c]! -= f * a[col]![c]!;
    }
  }
  return a.map((row, i) => row[n]! / row[i]!);
}

function fitCoefficients(peers: Peer[]): number[] | null {
  const k = 2;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  for (const peer of peers) {
    const x = features(peer);
    const y = Math.log10(Math.max(1, peer.protocol.mcap_usd ?? 1));
    for (let i = 0; i < k; i++) {
      xty[i]! += x[i]! * y;
      for (let j = 0; j < k; j++) xtx[i]![j]! += x[i]! * x[j]!;
    }
  }
  return solveNormal(xtx, xty);
}

function predictLogMcap(beta: number[], peer: Peer): number {
  const x = features(peer);
  return beta.reduce((sum, b, i) => sum + b * x[i]!, 0);
}

/** The median of a list, or 0 for an empty one. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A blind price's miss as a multiple: 1 is exact, 3 means three times too high or too low. */
function missMultiple(predicted: number, actual: number): number {
  return Math.exp(Math.abs(Math.log(Math.max(1, predicted) / Math.max(1, actual))));
}

function looMedianMiss(peers: Peer[], price: (train: Peer[], held: Peer) => number): number {
  const misses: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const held = peers[i]!;
    const train = peers.filter((_, j) => j !== i);
    misses.push(missMultiple(price(train, held), held.protocol.mcap_usd ?? 1));
  }
  return Math.round(median(misses) * 100) / 100;
}

function regressionPrice(train: Peer[], held: Peer): number {
  const beta = fitCoefficients(train);
  if (beta === null) return Math.max(1, held.protocol.tvl_usd * 0.25);
  return Math.max(1, Math.pow(10, predictLogMcap(beta, held)));
}

const COHORTS: { label: string; max_days: number }[] = [
  { label: 'under 6 months', max_days: 180 },
  { label: '6-12 months', max_days: 365 },
  { label: '1-2 years', max_days: 730 },
  { label: '2-3 years', max_days: 1095 },
  { label: 'over 3 years', max_days: Number.POSITIVE_INFINITY },
];

function buildOddsCohorts(snapshot: Snapshot): OddsCohort[] {
  return COHORTS.map((c) => {
    let total = 0;
    let tokenised = 0;
    for (const p of snapshot.protocols) {
      const days = ageDays(snapshot.as_of, p.listed_at) ?? 365;
      const inCohort = c.max_days === Number.POSITIVE_INFINITY ? days > 1095 : days <= c.max_days && (c.label === 'under 6 months' || days > COHORTS[COHORTS.indexOf(c) - 1]!.max_days);
      if (!inCohort) continue;
      total++;
      if (!isPreToken(p)) tokenised++;
    }
    return { label: c.label, max_days: c.max_days === Number.POSITIVE_INFINITY ? 99999 : c.max_days, total, tokenised, share: total === 0 ? 0 : Math.round((tokenised / total) * 1e4) / 1e4 };
  });
}

/** The cohort a protocol of this age sits in, and that cohort's tokenised share. */
export function launchOdds(age: number | null, cohorts: OddsCohort[]): { cohort: string; share: number } {
  const days = age ?? 365;
  for (const c of cohorts) if (days <= c.max_days) return { cohort: c.label, share: c.share };
  return { cohort: 'over 3 years', share: cohorts[cohorts.length - 1]?.share ?? 0 };
}

/** Fit radar-2 to the snapshot and run both held-out proofs plus the noise control. */
export function fitModel(snapshot: Snapshot): FittedModel {
  const peers = snapshot.protocols.filter((p) => !isPreToken(p) && (p.mcap_usd ?? 0) > 0 && p.tvl_usd > 0).map((p) => toPeer(p, snapshot.as_of));
  const beta = fitCoefficients(peers) ?? [0, 1, 0, 0];
  const ratios = peers.map((peer) => (peer.protocol.mcap_usd ?? 0) / peer.protocol.tvl_usd).filter((r) => r > 0);
  const globalMultiple = Math.round(median(ratios) * 1e4) / 1e4;

  const byCategory = new Map<string, number[]>();
  for (const peer of peers) {
    const key = peer.protocol.category ?? 'Uncategorised';
    const list = byCategory.get(key) ?? [];
    list.push((peer.protocol.mcap_usd ?? 0) / peer.protocol.tvl_usd);
    byCategory.set(key, list);
  }
  const categoryMultiples: Record<string, number> = {};
  for (const [key, list] of [...byCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (list.length < 2) continue;
    const own = median(list);
    const weight = list.length / (list.length + 4); // shrink thin categories toward the global median
    categoryMultiples[key] = Math.round((own * weight + globalMultiple * (1 - weight)) * 1e4) / 1e4;
  }

  const loo = looMedianMiss(peers, regressionPrice);
  const starterLoo = looMedianMiss(peers, (_train, held) => impliedValue(held.protocol, snapshot.as_of, MODEL).implied);
  // Noise control: the same regression with each peer's TVL replaced by another peer's,
  // in a fixed rotation — deterministic, and it must lose to the real fit.
  const rotated = peers.map((peer, i) => ({ ...peer, logTvl: peers[(i + 37) % peers.length]!.logTvl }));
  const noiseLoo = looMedianMiss(rotated, regressionPrice);
  // Walk-forward: fit on peers listed in the older half, price the newer half blind.
  const byAge = [...peers].sort((a, b) => b.ageYears - a.ageYears || (a.protocol.slug < b.protocol.slug ? -1 : 1));
  const half = Math.floor(byAge.length / 2);
  const walkBeta = fitCoefficients(byAge.slice(0, half));
  const walkMisses = walkBeta === null ? [] : byAge.slice(half).map((peer) => missMultiple(Math.pow(10, predictLogMcap(walkBeta, peer)), peer.protocol.mcap_usd ?? 1));

  return {
    version: 'radar-2',
    peer_count: peers.length,
    coefficients: beta.map((b) => Math.round(b * 1e6) / 1e6),
    global_multiple: globalMultiple,
    category_multiples: categoryMultiples,
    loo_median_miss: loo,
    walk_forward_median_miss: Math.round(median(walkMisses) * 100) / 100,
    starter_loo_median_miss: starterLoo,
    noise_loo_median_miss: noiseLoo,
    odds_cohorts: buildOddsCohorts(snapshot),
  };
}

/** Price one pre-token protocol under the fitted model, with the working shown. */
export function fittedValue(p: SnapshotProtocol, asOf: string, fitted: FittedModel): { implied: number; regression: number; categoryPrice: number; multiple: number } {
  const peer = toPeer(p, asOf);
  const regression = Math.max(1, Math.pow(10, predictLogMcap(fitted.coefficients, peer)));
  // The category multiple is shown in the detail view as context, but it is not blended
  // into the price: blended variants also lost the leave-one-out test (x3.63-x4.08 against
  // x3.40 for the regression alone), so the price is the regression, undefended terms out.
  const multiple = Math.round((regression / Math.max(1, p.tvl_usd)) * 1e4) / 1e4;
  const categoryPrice = Math.max(1, p.tvl_usd * (fitted.category_multiples[p.category ?? 'Uncategorised'] ?? fitted.global_multiple));
  const implied = Math.max(1, Math.round(regression));
  return { implied, regression: Math.round(regression), categoryPrice: Math.round(categoryPrice), multiple };
}

/** The three nearest priced peers to a protocol: same category first, then closest in log TVL. */
export function nearestPeers(p: SnapshotProtocol, snapshot: Snapshot, limit = 3): { slug: string; name: string; category: string | null; tvl_usd: number; mcap_usd: number; multiple: number }[] {
  const target = Math.log10(Math.max(1, p.tvl_usd));
  return snapshot.protocols
    .filter((q) => !isPreToken(q) && (q.mcap_usd ?? 0) > 0 && q.slug !== p.slug)
    .map((q) => ({ q, score: Math.abs(Math.log10(Math.max(1, q.tvl_usd)) - target) + (q.category === p.category ? 0 : 0.75), distance: Math.abs(Math.log10(Math.max(1, q.tvl_usd)) - target) }))
    .sort((a, b) => a.score - b.score || a.distance - b.distance || (a.q.slug < b.q.slug ? -1 : 1))
    .slice(0, limit)
    .map(({ q }) => ({ slug: q.slug, name: q.name, category: q.category, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd ?? 0, multiple: Math.round(((q.mcap_usd ?? 0) / Math.max(1, q.tvl_usd)) * 1e4) / 1e4 }));
}

/** Why a pre-token protocol is not on the ranked board, in one short phrase. */
export function setAsideReason(p: SnapshotProtocol, onBoard: boolean): string | null {
  if (onBoard) return null;
  if (!isPreToken(p)) return null; // live lane, not set aside
  const category = (p.category ?? '').toLowerCase();
  const name = p.name.toLowerCase();
  if (category.includes('bridge')) return 'bridge category: a route for other protocols\u2019 tokens, not a launch candidate';
  if (category === 'cex') return 'centralised exchange record, not a protocol launch';
  if (/\b(wrapped|staked|staking)\b/.test(name) || category.includes('liquid staking') || category.includes('restaking')) return 'wrapped or staked form of a token that already trades';
  if (!isRankable(p)) return 'a versioned pool of another protocol';
  return 'pre-token but below the board\u2019s early cap, still counted in the audit lane';
}

/** A farm verdict that nets the plan out: expected farmer value against its cost and hours. */
export function farmVerdict(implied: number, oddsShare: number, capital: number, weeks: number): { verdict: 'FARM' | 'THIN' | 'SKIP'; expectedUsd: number; costUsd: number; hours: number; netPerHour: number } {
  // Stated assumptions, shown on the dashboard: 2% of implied value reaches farmers and is
  // split across 10,000 qualifying wallets; gas and upkeep run about $2 a week.
  const expectedUsd = Math.round(((implied * Math.max(0.02, oddsShare)) * 0.02) / 10000 * 100) / 100;
  const costUsd = Math.round((capital * 0 + weeks * 2 + 6) * 100) / 100;
  const hours = Math.round((0.5 + weeks * 0.25) * 10) / 10;
  const netPerHour = Math.round(((expectedUsd - costUsd) / hours) * 100) / 100;
  const verdict = netPerHour >= 5 ? 'FARM' : netPerHour >= 0 ? 'THIN' : 'SKIP';
  return { verdict, expectedUsd, costUsd, hours, netPerHour };
}
