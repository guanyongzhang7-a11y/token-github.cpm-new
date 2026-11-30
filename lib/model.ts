// Token Launch Radar — the model.
//
// One sealed DefiLlama snapshot in, one ranked board out. The board ranks every protocol that
// records no token and is not a wrapped, staked or bridged product of a token that already
// trades — the watchlist's own product screen, applied at every size, not only above its
// $50M floor. The snapshot's watchlist (40 protocols) is the floor: every one of its slugs is
// on the board, and the board reaches far below the floor to the early protocols a radar
// exists to find.
//
// Implied value is priced the way the market prices the protocols that already launched.
// For each category, the snapshot's token-bearing protocols give an observed distribution of
// market cap over TVL; a pre-token protocol is priced off its own category's median, shrunk
// toward the market-wide median when the category has few traded peers, then adjusted by
// three factors that follow from the snapshot's own figures:
//
//   implied = TVL x peer_multiple(category)
//                 x growth_multiplier    (7-day TVL change, damped and clamped)
//                 x maturity_multiplier  (track record: days listed with no token)
//                 x breadth_multiplier   (how many chains the TVL sits on)
//
// No protocol name is ever special-cased: one function scores every row, and every row of
// board.json carries the model's own inputs, so a reader can recompute each number.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Raised when the snapshot does not parse; the message says what is wrong. */
export class SnapshotError extends Error {}

/** Parse and lightly validate the sealed snapshot. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot is not valid JSON');
  }
  const doc = raw as Partial<Snapshot>;
  if (typeof doc.as_of !== 'string' || !Array.isArray(doc.protocols) || !Array.isArray(doc.watchlist)) {
    throw new SnapshotError('snapshot lacks as_of, protocols or watchlist');
  }
  return doc as Snapshot;
}

/** Whole days from a protocol's listed_at to the snapshot's as_of; null when either is unknown. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const parse = (s: string): number | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m === null) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };
  const a = parse(asOf);
  const b = parse(listedAt);
  if (a === null || b === null) return null;
  return Math.max(0, Math.round((a - b) / 86_400_000));
}

/** A protocol records no token when DefiLlama carries neither a CoinGecko id nor a symbol. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/**
 * A wrapped, staked or bridged product of a token that already trades is not a launch still
 * to come. This is the watchlist's product screen, word for word, applied at every TVL.
 */
export function isProductOfTradedToken(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (VERSION_MARKER.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x));
}

/** The board's universe: records no token, and not a product of one that trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  return recordsNoToken(p) && !isProductOfTradedToken(p);
}

// ---------------------------------------------------------------------------
// Peer pricing: what the market pays for a dollar of TVL, by category.
// ---------------------------------------------------------------------------

/** Peer counts shrink a thin category's median toward the market's: n/(n+K) of the way. */
export const SHRINK_K = 10;
/** A category multiple is never priced outside this band, however wild its peers are. */
export const MULTIPLE_MIN = 0.02;
export const MULTIPLE_MAX = 2.5;
/** One peer's ratio is evidence, not gospel: winsorised before any median is taken. */
export const RATIO_MIN = 0.01;
export const RATIO_MAX = 3;

export interface PeerStats {
  /** Traded peers behind the number (snapshot protocols of the category with a market cap). */
  peers: number;
  /** The category's raw median market-cap/TVL, before shrinkage; null when it has no peers. */
  median: number | null;
  /** The multiple the model applies, after shrinkage toward the market median. */
  multiple: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Observed market-cap/TVL ratios of the snapshot's traded protocols, global and by category. */
export function peerMultiples(snapshot: Snapshot): { global: PeerStats; byCategory: Map<string, PeerStats> } {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = Math.min(RATIO_MAX, Math.max(RATIO_MIN, p.mcap_usd / p.tvl_usd));
    all.push(ratio);
    const key = p.category ?? '';
    const list = ratios.get(key) ?? [];
    list.push(ratio);
    ratios.set(key, list);
  }
  const globalMedian = all.length > 0 ? median(all) : 0.1;
  const global: PeerStats = { peers: all.length, median: globalMedian, multiple: clampMultiple(globalMedian) };
  const byCategory = new Map<string, PeerStats>();
  for (const [key, list] of ratios) {
    const med = median(list);
    const w = list.length / (list.length + SHRINK_K);
    const shrunk = w * med + (1 - w) * globalMedian;
    byCategory.set(key, { peers: list.length, median: med, multiple: clampMultiple(shrunk) });
  }
  return { global, byCategory };
}

function clampMultiple(x: number): number {
  return Math.min(MULTIPLE_MAX, Math.max(MULTIPLE_MIN, x));
}

/** The peer stats a protocol is priced from: its category's, or the market's when it has none. */
export function peersFor(p: SnapshotProtocol, peers: { global: PeerStats; byCategory: Map<string, PeerStats> }): PeerStats {
  return peers.byCategory.get(p.category ?? '') ?? peers.global;
}

// ---------------------------------------------------------------------------
// The three adjustments.
// ---------------------------------------------------------------------------

/** A week of TVL growth is a signal, not a verdict: damped, and clamped before it is applied. */
export function growthMultiplier(change7d: number | null): number {
  const g = Math.min(100, Math.max(-50, change7d ?? 0));
  return 1 + (g / 100) * 0.35;
}

/**
 * A protocol that has run for years with no token has a record a launch can be priced on;
 * one listed last month has mostly promise. Saturating: the second year adds less than the
 * first. An unknown listing date is priced neutrally, a little under a known one-year record.
 */
export function maturityMultiplier(age: number | null): number {
  if (age === null) return 0.92;
  return 0.78 + 0.4 * (1 - Math.exp(-age / 720));
}

/** TVL spread over several chains is distribution a launch inherits; capped at six extra. */
export function breadthMultiplier(chainCount: number): number {
  return 1 + 0.03 * Math.min(Math.max(chainCount - 1, 0), 6);
}

/** How much of the model's story a row's inputs can carry: peers behind it, and known dates. */
export type Confidence = 'high' | 'medium' | 'low';
export function confidenceOf(peers: number, age: number | null): Confidence {
  if (peers >= 8 && age !== null) return 'high';
  if (peers >= 3) return 'medium';
  return 'low';
}

// ---------------------------------------------------------------------------
// Farm plans: concrete steps, priced, from the protocol's own figures.
// ---------------------------------------------------------------------------

/** A core position sized to the protocol's scale: bigger protocols absorb bigger farms. */
export function positionTier(tvl: number): string {
  if (tvl >= 1_000_000_000) return '$2,000-$10,000';
  if (tvl >= 250_000_000) return '$1,000-$5,000';
  if (tvl >= 50_000_000) return '$500-$2,500';
  if (tvl >= 10_000_000) return '$250-$1,000';
  return '$100-$500';
}

const GAS_USD: Record<string, string> = {
  Ethereum: '$4-$12',
  Solana: '$0.02-$0.10',
  Bitcoin: '$1-$3',
  Binance: '$0.10-$0.30',
  Arbitrum: '$0.05-$0.25',
  Base: '$0.02-$0.10',
  Avalanche: '$0.10-$0.40',
  Polygon: '$0.01-$0.03',
  Optimism: '$0.05-$0.20',
  Tron: '$0.50-$1.50',
  Sui: '$0.01-$0.05',
  'Hyperliquid L1': '$0.01-$0.05',
  Monad: '$0.01-$0.05',
  Plasma: '$0.01-$0.05',
  Ripple: 'under $0.01',
};

function gasFor(chain: string): string {
  return GAS_USD[chain] ?? '$0.10-$0.50';
}

function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${n}`;
}

interface PlanContext {
  name: string;
  category: string;
  mainChain: string;
  chains: string[];
  tvl: number;
  tier: string;
  gas: string;
}

/** The per-category middle steps of a plan: what a farmer actually does on this protocol. */
function playbook(ctx: PlanContext): [string, string] {
  const { name, mainChain, tier } = ctx;
  const cat = ctx.category;
  if (/Lending|Collateral/.test(cat)) {
    return [
      `Supply ${tier} of stablecoins or ETH to ${name}'s main ${mainChain} market and keep the position open; supplied balances are the balance a points or launch snapshot reads first.`,
      `Borrow 30-40% against the supply and redeposit it once (a single loop, not leverage stacking) to deepen the position, then repay and re-borrow monthly so the activity is spread over time, not one day.`,
    ];
  }
  if (/Dex|Derivatives|Options|Prediction/.test(cat)) {
    return [
      `Trade ${name} weekly with real size: 8-12 swaps or orders a week totalling roughly ${tier} of volume on ${mainChain}, spread across days, since consistent weeks outweigh one large day.`,
      `Provide liquidity to one flagship pool or vault with the ${tier} position and leave it through at least two weekly epochs; remove and re-add only when the pool's terms change.`,
    ];
  }
  if (/Curator|Allocator|Liquidity Manager/.test(cat)) {
    return [
      `Deposit ${tier} split across two or three of ${name}'s curated vaults on ${mainChain} rather than one: curators allocate across markets, and holding several vault shares is the exposure a launch would reward.`,
      `Rebalance quarterly between the vaults as their yields move, and keep every deposit receipt; withdraw nothing in the first eight weeks, since curator programs read holding time as well as size.`,
    ];
  }
  if (/Yield|Farm/.test(cat)) {
    return [
      `Deposit ${tier} into ${name}'s highest-TVL vault on ${mainChain} and switch auto-compounding on where offered; vault shares held over months are the record that matters.`,
      `Claim and restake rewards every two weeks instead of selling them, and add a second, smaller vault position after the first month to show breadth across the product.`,
    ];
  }
  if (/RWA/.test(cat)) {
    return [
      `Complete ${name}'s onboarding or KYC where its RWA products require it, then buy and hold ${tier} of its flagship tokenised asset on ${mainChain}; RWA launches reward holders of record, not traders.`,
      `Hold the position untouched for a full quarter and take any yield in the product's own payout asset; add to it monthly in small tranches rather than moving it between products.`,
    ];
  }
  if (/CDP|Stablecoin/.test(cat)) {
    return [
      `Open a vault on ${name} with ${tier} of collateral on ${mainChain} and mint its stablecoin at a conservative ratio (keep collateral above 200% of the debt) so the position survives volatility.`,
      `Put the minted stablecoin to work inside the same ecosystem (a lending market or liquidity pool), and adjust collateral monthly; an open, healthy vault held for months is the footprint to build.`,
    ];
  }
  if (/Basis/.test(cat)) {
    return [
      `Deposit ${tier} of stablecoins into ${name}'s basis vault on ${mainChain}; the vault runs the hedge, and your share of it is the position a launch snapshot would read.`,
      `Leave the deposit through at least two funding cycles (about eight weeks) and top it up after any month the vault reports positive carry, rather than rotating out for short-term yield.`,
    ];
  }
  if (/Chain/.test(cat)) {
    return [
      `Bridge ${tier} onto ${name} and use the chain itself weekly: swaps, a lending position and one NFT or naming action a week, since a chain's own launch reads native activity above all.`,
      `Hold a native balance and keep transacting through two monthly epochs; deploy a trivial contract or register a name if the chain offers one, which marks the wallet as a builder, not a passer-by.`,
    ];
  }
  if (/Staking|Restaking/.test(cat)) {
    return [
      `Stake ${tier} through ${name} on ${mainChain} and hold the receipt position without interruption; staking launches read duration as well as size.`,
      `Restake or delegate the receipt into one of the protocol's own follow-on products where offered, and claim rewards monthly instead of compounding daily to keep a visible, regular activity trail.`,
    ];
  }
  if (/Bridge/.test(cat)) {
    return [
      `Bridge ${tier} through ${name} in both directions twice a month, varying the routes and destination chains; bridge programs read distinct routes and repeat months, not one large transfer.`,
      `Keep a working balance on two destination chains and use one local application on each after bridging, so the wallet reads as a user of the network, not a single hop.`,
    ];
  }
  if (/Index/.test(cat)) {
    return [
      `Buy and hold ${tier} of ${name}'s flagship index product on ${mainChain}; index protocols read holding period and balance at snapshot time.`,
      `Rebalance with the index quarterly and add a small monthly tranche, keeping the position continuous for at least one full quarter.`,
    ];
  }
  if (/Insurance/.test(cat)) {
    return [
      `Stake ${tier} into ${name}'s cover pools on ${mainChain} and leave it staked for a full quarter; cover capital held through time is the exposure a launch rewards.`,
      `Buy one small cover policy for a position you actually hold, and renew it once, so the wallet shows both sides of the product: capital and customer.`,
    ];
  }
  if (/Payment|Card/.test(cat)) {
    return [
      `Sign up for ${name}, complete its verification, and route ${tier} of ordinary monthly spending or transfers through it; payment products reward transacting users, not depositors.`,
      `Keep the account active every month (at least four real transactions) and hold a standing balance between spends, since dormancy is what these programs filter out.`,
    ];
  }
  return [
    `Use ${name}'s flagship product on ${mainChain} with a ${tier} position and keep it open; a held position plus regular use is the footprint every launch program reads.`,
    `Transact on a weekly cadence (one or two actions a week, every week) rather than in a single burst, and add a second product surface of ${name} after the first month.`,
  ];
}

/**
 * The farm plan for one protocol: setup, the category's own work, and the discipline that
 * keeps it eligible. Every step names what it costs or how long it takes.
 */
export function farmPlan(p: SnapshotProtocol): string[] {
  const mainChain = p.chains[0] ?? 'Ethereum';
  const ctx: PlanContext = {
    name: p.name,
    category: p.category ?? 'Protocol',
    mainChain,
    chains: p.chains,
    tvl: p.tvl_usd,
    tier: positionTier(p.tvl_usd),
    gas: gasFor(mainChain),
  };
  const [mid1, mid2] = playbook(ctx);
  const { name } = ctx;
  const multi = p.chains.length > 1
    ? `Repeat the core position on a second chain (${p.chains[1]}) at half size after the first month: ${name} counts ${p.chains.length} chains of TVL, and multi-chain users are the ones its reports can see. Cost: one bridge transfer plus ${gasFor(p.chains[1] ?? mainChain)} a transaction there.`
    : `Stay on ${mainChain} and deepen the one position instead of spreading thin: ${name} runs on a single chain, so consistency there is the whole signal. Cost: ${ctx.gas} a transaction.`;
  return [
    `Set up a dedicated wallet and fund it on ${mainChain} with the position money plus a gas float. Cost: one exchange withdrawal (about $1-$5) and ${ctx.gas} per transaction on ${mainChain}; time: about 30 minutes, once.`,
    mid1,
    mid2,
    multi,
    `Join ${name}'s own points, quests or governance surface if it runs one and check the position weekly (15 minutes a week); screenshot balances monthly so you hold your own record whatever the program later publishes.`,
    `Budget and horizon: expect ${ctx.gas} a transaction and roughly $20-$80 a month all-in at this size; run the plan for at least 10-12 weeks before judging it, and exit only if ${name} announces a snapshot is complete or its TVL falls by half from ${money(p.tvl_usd)}.`,
  ];
}

// ---------------------------------------------------------------------------
// The board.
// ---------------------------------------------------------------------------

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  implied_multiple: number;
  model: {
    peer_multiple: number;
    peer_median: number | null;
    peers: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    confidence: Confidence;
  };
  farm_steps: string[];
}

export interface Radar {
  as_of: string;
  floor_usd: number;
  scanned: number;
  pre_token: number;
  board_size: number;
  watchlist_size: number;
  global_multiple: number;
  rows: BoardRow[];
}

/** Score every rankable protocol and rank the board by implied value. */
export function buildRadar(snapshot: Snapshot): Radar {
  const peers = peerMultiples(snapshot);
  const watch = new Set(snapshot.watchlist);
  const rows: BoardRow[] = [];
  let preToken = 0;
  for (const p of snapshot.protocols) {
    if (!recordsNoToken(p)) continue;
    preToken += 1;
    if (!isRankable(p)) continue;
    const stats = peersFor(p, peers);
    const age = ageDays(snapshot.as_of, p.listed_at);
    const growth = growthMultiplier(p.change_7d);
    const maturity = maturityMultiplier(age);
    const breadth = breadthMultiplier(p.chains.length);
    const implied = Math.max(1, Math.round(p.tvl_usd * stats.multiple * growth * maturity * breadth));
    rows.push({
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: age,
      on_watchlist: watch.has(p.slug),
      implied_value_usd: implied,
      implied_multiple: Math.round((implied / p.tvl_usd) * 1000) / 1000,
      model: {
        peer_multiple: Math.round(stats.multiple * 10000) / 10000,
        peer_median: stats.median === null ? null : Math.round(stats.median * 10000) / 10000,
        peers: stats.peers,
        growth_multiplier: Math.round(growth * 10000) / 10000,
        maturity_multiplier: Math.round(maturity * 10000) / 10000,
        breadth_multiplier: Math.round(breadth * 10000) / 10000,
        confidence: confidenceOf(stats.peers, age),
      },
      farm_steps: farmPlan(p),
    });
  }
  rows.sort((a, b) =>
    b.implied_value_usd - a.implied_value_usd ||
    b.tvl_usd - a.tvl_usd ||
    (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });
  return {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    scanned: snapshot.protocols.length,
    pre_token: preToken,
    board_size: rows.length,
    watchlist_size: snapshot.watchlist.length,
    global_multiple: Math.round(peers.global.multiple * 10000) / 10000,
    rows,
  };
}

/** The gate's board rules, checked before anything is written; a sentence, or null. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, outside 100-4000`;
  const slugs = new Set(rows.map((r) => r.slug));
  if (slugs.size !== rows.length) return 'a slug appears twice';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of rows) if (!known.has(r.slug)) return `${r.slug} is not in the snapshot`;
  for (const slug of snapshot.watchlist) if (!slugs.has(slug)) return `watchlist slug ${slug} is missing`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank ${r.rank} out of place`;
    if (i > 0 && rows[i - 1]!.implied_value_usd < r.implied_value_usd) return 'implied value rises with rank';
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has a bad implied value`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `${r.slug} has a farm step of ${len} characters`;
    }
  }
  if (new Set(rows.map((r) => r.implied_value_usd)).size < 2) return 'every implied value is the same';
  return null;
}

/** The dashboard's data: the same board, compact, as a script the page reads with no network. */
export function dataScript(radar: Radar): string {
  const compact = {
    as_of: radar.as_of,
    floor_usd: radar.floor_usd,
    scanned: radar.scanned,
    pre_token: radar.pre_token,
    board_size: radar.board_size,
    watchlist_size: radar.watchlist_size,
    global_multiple: radar.global_multiple,
    rows: radar.rows.map((r) => ({
      r: r.rank,
      s: r.slug,
      n: r.name,
      c: r.category,
      ch: r.chains,
      t: r.tvl_usd,
      g: r.change_7d,
      a: r.age_days,
      w: r.on_watchlist,
      v: r.implied_value_usd,
      m: r.implied_multiple,
      pm: r.model.peer_multiple,
      pn: r.model.peers,
      gm: r.model.growth_multiplier,
      mm: r.model.maturity_multiplier,
      bm: r.model.breadth_multiplier,
      cf: r.model.confidence,
      f: r.farm_steps,
    })),
  };
  return `window.RADAR = ${JSON.stringify(compact)};\n`;
}
