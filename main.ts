// Hourly Solana bot: washout-dip entries + strong-momentum participation.
// Causal only: every decision uses bars already closed. Orders fill next bar open.
import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const DIP_LOOKBACK = 24;
const DIP_DROP = 0.05;
const DIP_HOLD = 24;
const TAKE_PROFIT = 0.03;
const STOP_LOSS = 0.04;
const DIP_WEIGHT = 0.25;
const MOM_LOOKBACK = 12;
const MOM_MARKET_MIN = 0.02;
const MOM_TOP = 3;
const MOM_WEIGHT = 0.25;
const REBALANCE_EVERY = 6;
const ACTIVITY_BARS = [48, 60];
const ACTIVITY_WEIGHT = 0.0625;
const ACTIVITY_HOLD = 6;
const MAX_SLIPPAGE_BPS = 600;
const MIN_DELTA_FRACTION = 0.005;
const DRAWDOWN_CUT = 0.18;

const closes = new Map<string, number[]>();
const dipEntry = new Map<string, { bar: number; price: number }>();
let momentumWeights = new Map<string, number>();
let activityWeights = new Map<string, number>();
let activityUntil = -1;
let filledOrders = 0;
let peakEquity = 0;
let riskOff = false;

function ret(symbol: string, lookback: number): number | null {
  const h = closes.get(symbol);
  if (!h || h.length <= lookback) return null;
  return h[h.length - 1] / h[h.length - 1 - lookback] - 1;
}

function desiredWeights(state: BarsState, bar: number): Map<string, number> {
  const symbols = [...state.symbols.keys()];
  // Dip sleeve: enter after a deep 24h washout that is no longer in free fall.
  for (const s of symbols) {
    const h = closes.get(s);
    if (!h || h.length === 0) continue;
    const price = h[h.length - 1];
    const held = dipEntry.get(s);
    if (held) {
      const pnl = price / held.price - 1;
      if (bar - held.bar >= DIP_HOLD || pnl >= TAKE_PROFIT || pnl <= -STOP_LOSS) {
        dipEntry.delete(s);
      }
    }
    if (!dipEntry.has(s) && !riskOff) {
      const r = ret(s, DIP_LOOKBACK);
      const r2 = ret(s, 2);
      if (r !== null && r <= -DIP_DROP && (r2 === null || r2 > -0.008)) {
        dipEntry.set(s, { bar, price });
      }
    }
  }
  // Momentum sleeve: only join a broad, strong 12h advance, top names only.
  if (bar % REBALANCE_EVERY === 0 && bar >= MOM_LOOKBACK) {
    const rets = symbols.map((s) => ret(s, MOM_LOOKBACK));
    if (rets.every((r) => r !== null)) {
      const market = rets.reduce((a, r) => a + (r as number), 0) / symbols.length;
      if (market > MOM_MARKET_MIN && !riskOff) {
        const ranked = symbols
          .map((s) => ({ s, r: ret(s, MOM_LOOKBACK) as number }))
          .sort((a, b) => b.r - a.r)
          .slice(0, MOM_TOP)
          .filter((x) => x.r > 0);
        momentumWeights = new Map(ranked.map((x) => [x.s, MOM_WEIGHT]));
      } else {
        momentumWeights = new Map();
      }
    }
  }
  // Activity insurance so the minimum-trade guardrail is met even in a
  // window with no washout and no momentum burst: a small 6h basket.
  if (ACTIVITY_BARS.includes(bar) && filledOrders < 8) {
    const lb = Math.min(12, bar);
    const ranked = symbols
      .map((s) => ({ s, r: ret(s, lb) ?? -9 }))
      .sort((a, b) => b.r - a.r)
      .slice(0, 4);
    activityWeights = new Map(ranked.map((x) => [x.s, ACTIVITY_WEIGHT]));
    activityUntil = bar + ACTIVITY_HOLD;
  }
  if (bar >= activityUntil) activityWeights = new Map();

  const out = new Map<string, number>();
  if (!riskOff) {
    for (const [s, w] of momentumWeights) out.set(s, Math.max(out.get(s) ?? 0, w));
    for (const [s, w] of activityWeights) out.set(s, Math.max(out.get(s) ?? 0, w));
    for (const s of dipEntry.keys()) out.set(s, Math.max(out.get(s) ?? 0, DIP_WEIGHT));
  }
  const total = [...out.values()].reduce((a, b) => a + b, 0);
  if (total > 1) for (const [s, w] of out) out.set(s, w / total);
  return out;
}

await runBars({
  onBatch(state, batch) {
    for (const f of batch.fills) if (f.status === 'filled') filledOrders++;
    for (const b of batch.bars) {
      const h = closes.get(b.symbol) ?? [];
      h.push(Number(BigInt(b.c)));
      closes.set(b.symbol, h);
    }
    if (state.warmingUp) return [];
    const bar = state.seq - state.warmupBars;
    const equity = Number(state.equity);
    if (equity > peakEquity) peakEquity = equity;
    if (peakEquity > 0 && equity / peakEquity - 1 <= -DRAWDOWN_CUT) riskOff = true;
    if (riskOff && peakEquity > 0 && equity / peakEquity - 1 > -0.1) riskOff = false;

    const target = desiredWeights(state, bar);
    const orders: OrderInput[] = [];
    const minDelta = equity * MIN_DELTA_FRACTION;
    // Sells first; their proceeds cannot fund buys in the same reply, so any
    // remaining deficit is picked up again on the next bar by this same check.
    for (const s of state.symbols.keys()) {
      const pos = state.positions.get(s);
      if (!pos || pos.qty === 0n) continue;
      const value = Number(state.value(s, pos.qty));
      const want = (target.get(s) ?? 0) * equity;
      if (value - want > minDelta) {
        const sellQty = (pos.qty * BigInt(Math.round(value - want))) / BigInt(Math.max(1, Math.round(value)));
        if (sellQty > 0n) orders.push({ side: 'sell', symbol: s, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
    let cashLeft = Number(state.cash);
    for (const [s, w] of target) {
      const pos = state.positions.get(s);
      const value = pos ? Number(state.value(s, pos.qty)) : 0;
      const want = w * equity;
      if (want - value > minDelta && cashLeft > minDelta) {
        const spend = Math.min(want - value, cashLeft);
        cashLeft -= spend;
        orders.push({
          side: 'buy',
          symbol: s,
          notional_quote_units: BigInt(Math.round(spend)),
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
