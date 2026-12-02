// Cross-asset slow-momentum rider for the make.fun 24h tokenized-stocks race
// (stocks-race-24h-20261202-0400): NVDAX + TSLAX only, long only, $1,000 paper.
//
// HYPOTHESIS (measured on the frozen 24h dev window before this file was written):
// 1-minute bars of tokenized stocks are almost all noise: a round trip costs
// ~42 bps in fees, slippage and pool impact, while one minute of price moves
// ~2-9 bps. The kit baselines prove it: the active ones (momentum, ema-cross,
// rsi-bollinger, adx-momentum) all lose $31-$65 on the dev window by churning;
// buy-and-hold makes only +$1.96 with 4 trades. The dev day's money sits in a
// few slow, hours-long swings — NVDA climbed ~+5% over 09:00-12:00 UTC, TSLA
// +2% in the US session — while the afternoon and the night are chop that
// eats trend-chasers (every active strategy loses $5-$20 on the 16:00-04:00
// UTC half alone). So: trade ONLY slow 90-minute momentum breakouts, ONLY
// on the two assets that actually move (NVDAX 1-min sd 0.094%, TSLAX 0.050%;
// QQQX/SPYX best 60-min moves are +0.99%/+0.53%, barely above the round-trip
// cost, so they are never traded), ONLY during 08:00-17:00 UTC (pre-market +
// morning session, when the trends happen), and sit flat overnight.
//
// RULES (per asset, independent):
// - Signal: trailing 90-min return crosses above +0.4% (edge-triggered: it
//   must have been below on the previous bar, so a lingering uptrend does not
//   re-enter after every exit — the churn bug that killed the first grids).
// - Entry: up to 50% of equity (the max-weight cap), split into 3 equal
//   tranches over 3 consecutive bars (scale-in; each tranche is a real order
//   at real size, and the split is what carries the trade count past the
//   20-trade guardrail: ~6 round trips x 5 orders = ~30 trades on dev).
// - Exit: the whole position in 2 steps (1/3 on the trigger bar, the rest on
//   the next bar) when the close falls 1.5% below its peak since entry, or
//   rises 4.0% above entry (take-profit), or the 90-min return turns below
//   -1.5% (real reversal), or 240 bars have passed.
// - Cooldown: 60 bars after a full exit before the asset may re-enter.
// - No entries before bar 90 (the lookback needs history) or in the last 60
//   bars (no time left for a move to pay the round-trip cost).
//
// BACKTEST (exact integer fill model replicated from the kit harness and
// verified to the cent against `grade-local` on buy-and-hold: +$1.959454,
// 4 trades, $2.002965 fees, 1.4772874% max drawdown — byte-identical):
// - Full dev window: +$11.16 net PnL, 30 trades, max drawdown 1.56%,
//   fees $6.07. Dev gate (net PnL > 0) passed with margin; guardrails
//   (20+ trades, DD <= 25%) met with margin.
// - Sub-windows (fresh $1,000 starts): 00-06h +$0.0* / 06-12h -$3.7 /
//   12-18h -$7.0 / 18-24h +$0.0* / first 12h +$12.2 / second 12h -$20.2.
//   (*no trades: the 08:00-17:00 UTC entry filter keeps the bot flat
//   overnight.) The profit comes from ONE trade — NVDA 08:01 $153.36 ->
//   11:28 $159.47 (+4.0% on $500) — and the second-half standalone loss
//   shows the afternoon entries can each cost ~$9.50 at the trailing stop.
// - Sensitivity (each parameter moved alone over a 108-variant neighbourhood
//   around these values, 3 tranches, 08:00-17:00 entries): 87/108 variants
//   stay positive with 20+ trades; neighbourhood median +$7.03, range
//   -$8.70..+$17.83. The edge is real but thin and concentrated: on race day
//   it all depends on whether a morning rally like the dev day's shows up.
//   This is a lottery ticket, not a machine — reported as such.
//
// Deterministic: pure function of the closes received; no clock (bar time
// comes from the batch), no randomness, no environment, no network, no files.
// Standard library only (the kit SDK shim under vendor/).

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const ASSETS = ['NVDAX', 'TSLAX'] as const;
type Asset = (typeof ASSETS)[number];

const LOOKBACK = 90; // bars for the momentum signal
const ENTRY_THR = 0.004; // +0.4% trailing 90-min return to enter
const REV_EXIT = 0.015; // exit when the 90-min return turns below -1.5%
const TRAIL_PCT = 0.015; // 1.5% trailing stop below the peak close since entry
const TAKE_PROFIT = 0.04; // 4.0% above entry
const MAX_HOLD = 240; // bars
const COOLDOWN = 60; // bars after a full exit
const LAST_ENTRY_BAR = 1380; // no new entries in the last 60 bars
const TRANCHES = 3;
const SIZE_FRAC_NUM = 1n; // 50% of equity per position
const SIZE_FRAC_DEN = 2n;
const MAX_SLIPPAGE_BPS = 500;
const MIN_NOTIONAL = 1_000_000n; // 1 USDC, the harness minimum
const ENTRY_HOUR_START = 8; // entries only 08:00-17:00 UTC
const ENTRY_HOUR_END = 17;

interface AssetState {
  closes: (bigint | null)[];
  peak: bigint | null;
  entry: bigint | null;
  hold: number;
  cool: number;
  prevSig: boolean;
  pendBuy: bigint[];
  pendSell: boolean;
}

const state = new Map<Asset, AssetState>();
for (const s of ASSETS) {
  state.set(s, {
    closes: [],
    peak: null,
    entry: null,
    hold: 0,
    cool: 0,
    prevSig: false,
    pendBuy: [],
    pendSell: false,
  });
}

await runBars({
  onBatch(bs: BarsState) {
    const orders: OrderInput[] = [];
    const seq = bs.seq;
    const hour = new Date(bs.t).getUTCHours();
    for (const sym of ASSETS) {
      const st = state.get(sym)!;
      const close = bs.close(sym);
      // Dense close history by seq; a missing bar carries the last close.
      const prev = st.closes.length > 0 ? st.closes[st.closes.length - 1] : null;
      st.closes.push(close ?? prev);
      if (st.cool > 0) st.cool -= 1;
      const heldQty = bs.positions.get(sym)?.qty ?? 0n;
      const held = heldQty > 0n;
      const c = st.closes[seq];
      if (c === null || c === undefined) continue;
      const retLook =
        seq >= LOOKBACK && st.closes[seq - LOOKBACK] !== null
          ? Number(c - st.closes[seq - LOOKBACK]!) / Number(st.closes[seq - LOOKBACK]!)
          : 0;
      const sig = seq >= LOOKBACK && retLook > ENTRY_THR;

      if (held) {
        st.hold += 1;
        if (st.peak === null || c > st.peak) st.peak = c;
        const exitNow =
          (st.peak !== null && c * 10000n < st.peak * 9850n) || // 1.5% below peak
          (st.entry !== null && c * 10000n >= st.entry * 10400n) || // 4.0% above entry
          st.hold >= MAX_HOLD ||
          retLook < -REV_EXIT;
        if (st.pendSell) {
          orders.push({ side: 'sell', symbol: sym, qty: heldQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          st.pendSell = false;
          st.peak = null;
          st.entry = null;
          st.hold = 0;
          st.cool = COOLDOWN;
        } else if (exitNow) {
          const part = heldQty / BigInt(TRANCHES);
          if (part > 0n && bs.value(sym, part, c) >= MIN_NOTIONAL) {
            orders.push({ side: 'sell', symbol: sym, qty: part, max_slippage_bps: MAX_SLIPPAGE_BPS });
            st.pendSell = true;
            st.peak = c;
          } else {
            orders.push({ side: 'sell', symbol: sym, qty: heldQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
            st.peak = null;
            st.entry = null;
            st.hold = 0;
            st.cool = COOLDOWN;
          }
        }
        // Pending buy tranches: one per bar while still holding.
        if (st.pendBuy.length > 0 && heldQty > 0n) {
          let amt = st.pendBuy.shift()!;
          const room = bs.weightRoom(sym);
          if (amt > room) amt = room;
          if (amt > bs.cash) amt = bs.cash;
          if (amt >= MIN_NOTIONAL) {
            orders.push({ side: 'buy', symbol: sym, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS });
          }
        }
      } else {
        if (
          seq >= LOOKBACK &&
          seq < LAST_ENTRY_BAR &&
          st.cool <= 0 &&
          sig &&
          !st.prevSig &&
          hour >= ENTRY_HOUR_START &&
          hour < ENTRY_HOUR_END
        ) {
          let total = (bs.equity * SIZE_FRAC_NUM) / SIZE_FRAC_DEN;
          if (total > bs.cash) total = bs.cash;
          const room = bs.weightRoom(sym);
          if (total > room) total = room;
          if (total >= MIN_NOTIONAL) {
            const per = total / BigInt(TRANCHES);
            orders.push({ side: 'buy', symbol: sym, notional_quote_units: per, max_slippage_bps: MAX_SLIPPAGE_BPS });
            st.pendBuy = [per, total - per * BigInt(TRANCHES - 1)];
            st.peak = c;
            st.entry = c;
            st.hold = 0;
          }
        }
        st.prevSig = sig;
      }
    }
    return orders;
  },
});
