// Solana 1H bar paper sprint bot: balanced cash-default trend following.
// Variant tuned for a top-10 paid field: a smaller opening probe, three
// names held instead of two, and the first rebalance after a full 12 bars
// of history, trading a little tail upside for a higher chance of beating
// the buy-and-hold baseline.
//
// Protocol: the harness sends one hello line, then one batch per bar; this
// bot answers each batch with orders decided on that bar (fills land at the
// next bar's open). It is fully deterministic: no clock, no randomness, no
// network, no environment reads.
//
// Strategy (deliberately simple, no fitted parameters beyond round numbers):
//   1. A small equal-weight probe on the first batch so the bot participates
//      if the window opens in an uptrend, before any history exists.
//   2. From bar FIRST_REBAL on, every REBAL bars it re-scores every symbol by
//      volatility-normalised momentum (6h and 12h log returns) and keeps
//      only the top TOP_K names whose score is positive and whose close is
//      not below their 18-bar EMA. Everything else is sold back to cash.
//   3. Total exposure follows the equal-weight index trend: near EXPO_MIN
//      when the index is falling, near EXPO_MAX when it is rising, scaled
//      down further when realised index volatility is extreme.
//   4. A no-trade band (BAND of equity) suppresses churn: fees, slippage and
//      pool impact make small adjustments negative-expectancy.
//   5. Buys that could not be funded because sell proceeds land a bar later
//      are topped up on later batches once cash is available.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const PROBE = 0.35; // fraction of capital in the opening equal-weight probe
const FIRST_REBAL = 12; // first bar index that may rebalance
const REBAL = 12; // bars between rebalances (dev grading: fees dominated at 10)
const TOP_K = 3; // names held after a rebalance
const EXPO_MIN = 0.10; // exposure floor in a falling index
const EXPO_MAX = 0.95; // exposure ceiling in a rising index
const BAND = 0.05; // no-trade band, as a fraction of equity
const MAX_SLIPPAGE_BPS = 500;

const closes = new Map<string, number[]>();
let targets = new Map<string, number>(); // symbol -> target weight of equity
let lastRebal = -1_000_000;
let probed = false;

function logRet(hist: number[], n: number): number {
  const back = Math.min(n, hist.length - 1);
  if (back <= 0) return 0;
  return Math.log(hist[hist.length - 1]! / hist[hist.length - 1 - back]!);
}

function realisedVol(hist: number[], n: number): number {
  const rets: number[] = [];
  for (let i = Math.max(1, hist.length - n); i < hist.length; i++) {
    rets.push(Math.log(hist[i]! / hist[i - 1]!));
  }
  if (rets.length < 3) return 0.01;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const varSum = rets.reduce((a, r) => a + (r - mean) * (r - mean), 0);
  return Math.max(Math.sqrt(varSum / rets.length), 0.002);
}

function ema(hist: number[], n: number): number {
  const k = 2 / (n + 1);
  let e = hist[0]!;
  for (let i = 1; i < hist.length; i++) e = hist[i]! * k + e * (1 - k);
  return e;
}

function currentWeight(state: BarsState, symbol: string): number {
  const qty = state.positions.get(symbol)?.qty ?? 0n;
  if (qty === 0n || state.equity === 0n) return 0;
  return Number(state.value(symbol, qty)) / Number(state.equity);
}

function qtyForValue(state: BarsState, symbol: string, valueQuote: bigint): bigint {
  const info = state.symbols.get(symbol);
  const close = state.close(symbol);
  if (!info || close === null || close === 0n) return 0n;
  const numerator = valueQuote * 10n ** BigInt(info.qty_scale + info.price_scale);
  const denominator = close * 10n ** BigInt(state.hello.capital.quote_scale);
  return numerator / denominator;
}

function rebalance(state: BarsState, symbols: string[]): void {
  const scored = symbols.map((symbol) => {
    const hist = closes.get(symbol)!;
    const vol = realisedVol(hist, 24);
    const score =
      0.4 * (logRet(hist, 6) / (vol * Math.sqrt(6))) +
      0.6 * (logRet(hist, 12) / (vol * Math.sqrt(Math.min(12, hist.length - 1))));
    const trend = hist.length >= 8 ? Math.log(hist[hist.length - 1]! / ema(hist, 18)) : 0;
    return { symbol, score, vol, trend };
  });

  // Equal-weight index of log closes, normalised to each symbol's first bar.
  const len = Math.min(...symbols.map((s) => closes.get(s)!.length));
  const index: number[] = [];
  for (let j = 0; j < len; j++) {
    let sum = 0;
    for (const s of symbols) {
      const hist = closes.get(s)!;
      sum += Math.log(hist[hist.length - len + j]! / hist[hist.length - len]!);
    }
    index.push(sum / symbols.length);
  }
  const idxMom = index[index.length - 1]! - index[index.length - 1 - Math.min(12, len - 1)]!;
  const tail = index.slice(-Math.min(18, len));
  const idxTrend = index[index.length - 1]! - tail.reduce((a, b) => a + b, 0) / tail.length;
  const strength = Math.max(-1, Math.min(1, (idxMom * 2 + idxTrend * 3) / 0.04));
  let exposure = EXPO_MIN + ((EXPO_MAX - EXPO_MIN) * (strength + 1)) / 2;

  // Volatility gate: halve exposure in a volatility storm.
  const idxVol = realisedVol(index.map((x) => Math.exp(x)), 24);
  if (idxVol > 0.018) exposure *= 0.5;
  else if (idxVol > 0.012) exposure *= 0.7;

  const ranked = [...scored].sort((a, b) => b.score - a.score);
  let chosen = ranked.slice(0, TOP_K).filter((s) => s.score > 0 && s.trend > -0.005);
  if (chosen.length === 0) {
    chosen = ranked.slice(0, 1);
    exposure = Math.min(exposure, EXPO_MIN);
  }
  const raw = chosen.map((s) => Math.max(s.score, 0.05) / s.vol);
  const rawTotal = raw.reduce((a, b) => a + b, 0);
  targets = new Map(
    chosen.map((s, i) => [s.symbol, Math.min(0.25, (exposure * raw[i]!) / rawTotal)]),
  );
}

await runBars({
  onBatch(state, batch) {
    const symbols = state.hello.symbols.map((s) => s.symbol);
    for (const bar of batch.bars) {
      const hist = closes.get(bar.symbol) ?? [];
      hist.push(Number(BigInt(bar.c)));
      closes.set(bar.symbol, hist);
    }
    if (state.warmingUp) return [];

    const orders: OrderInput[] = [];
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

    if (!probed) {
      probed = true;
      const priced = symbols.filter((s) => state.close(s) !== null);
      if (priced.length > 0) {
        const slice = (state.cash * BigInt(Math.round(PROBE * 1000))) / 1000n / BigInt(priced.length);
        if (slice >= minNotional) {
          for (const symbol of priced) {
            orders.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
          }
          return orders;
        }
      }
      return [];
    }

    const t = state.seq - state.warmupBars;
    const isRebal = t >= FIRST_REBAL && t - lastRebal >= REBAL;
    if (isRebal) {
      lastRebal = t;
      rebalance(state, symbols.filter((s) => (closes.get(s)?.length ?? 0) >= 4));
    }
    if (targets.size === 0) return [];

    // Sells only on a rebalance bar; buys may top up on any later bar once
    // the cash from those sells has actually landed.
    if (isRebal) {
      for (const symbol of symbols) {
        const cur = currentWeight(state, symbol);
        const tgt = targets.get(symbol) ?? 0;
        if (cur - tgt > BAND) {
          const sellValue = BigInt(Math.floor((cur - tgt) * Number(state.equity)));
          const held = state.positions.get(symbol)?.qty ?? 0n;
          const qty = qtyForValue(state, symbol, sellValue);
          const capped = qty > held ? held : qty;
          if (capped > 0n && state.value(symbol, capped) >= minNotional) {
            orders.push({ side: 'sell', symbol, qty: capped, max_slippage_bps: MAX_SLIPPAGE_BPS });
          }
        }
      }
    }

    let cashLeft = state.cash;
    for (const [symbol, tgt] of targets) {
      const cur = currentWeight(state, symbol);
      if (tgt - cur > BAND) {
        let spend = BigInt(Math.floor((tgt - cur) * Number(state.equity)));
        const room = state.weightRoom(symbol);
        if (spend > room) spend = room;
        if (spend > cashLeft) spend = cashLeft;
        // Impact guard: never pay more than ~40 bps of pool impact on a buy;
        // scale the order down instead of chasing a thin pool.
        const impact = state.impactBps(symbol, spend);
        if (impact !== null && impact > 40n) spend = (spend * 40n) / impact;
        if (spend >= minNotional) {
          orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
          cashLeft -= spend;
        }
      }
    }
    return orders;
  },
});
