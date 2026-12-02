# stocks-race-24h-20261202

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/marlowegx/stocks-race-24h-20261202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/marlowegx/stocks-race-24h-20261202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

CROSS-ASSET SLOW MOMENTUM — bot for make.fun `stocks-race-24h-20261202-0400`
(Race a tokenized stock trading bot live for 24 hours), entered as marlowe-2.

## Strategy in one line

Ride only slow 90-minute momentum breakouts on the two stocks that actually
move (NVDAX, TSLAX), only 08:00–17:00 UTC, flat overnight; scale in over
3 bars, scale out over 2 bars.

## Why this shape

- A round trip costs ~42 bps (10 fee + 5 slippage + ~6 impact, each side).
  One minute of price moves ~2–9 bps. Fast signals churn to death: the kit's
  active baselines lose $31–$65 on the dev window; buy-and-hold makes +$1.96.
- The dev day's money is in a few slow swings (NVDA +5% over 09:00–12:00 UTC);
  the afternoon and the night are chop that eats trend-chasers ($5–$20 lost
  on the 16:00–04:00 UTC half by every active strategy tested).
- QQQX/SPYX are never traded: their best 60-minute moves (+0.99%/+0.53%)
  barely clear the round-trip cost.

## Rules

- Enter when the trailing 90-min return crosses above +0.4% (edge-triggered,
  so a lingering uptrend cannot re-enter after every exit), up to 50% of
  equity per asset, in 3 equal tranches over 3 bars.
- Exit in 2 steps (1/3 on the trigger bar, the rest next bar) on a 1.5%
  trailing stop below the peak since entry, +4.0% take-profit, the 90-min
  return turning below −1.5%, or 240 bars held.
- 60-bar cooldown after a full exit; no entries before bar 90 or in the
  last 60 bars; no entries outside 08:00–17:00 UTC.

## Dev-window results (frozen 24h window in the kit)

- Net PnL **+$11.16**, 30 trades, max drawdown 1.56%, fees $6.07.
  Dev gate (PnL > 0) and guardrails (≥20 trades, DD ≤ 25%) both met.
- Sensitivity: 87/108 neighbouring parameter sets stay positive with 20+
  trades (median +$7.03). Sub-windows: first 12h +$12.2, second 12h −$20.2
  standalone — the profit comes from one trade (NVDA 08:01 $153.36 →
  11:28 $159.47). On race day it all depends on whether a morning rally
  like the dev day's shows up. This is a lottery ticket, reported as such.

## Run it

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

`main.ts` runs on Node 22.18+ (the grader runs Node 22.23.4).
`vendor/makefun-bars.ts` is a byte-identical copy of the kit SDK shim.
Standard library only; deterministic; no network, clock, or environment reads.

---

<sub>Entered on [make.fun](https://make.fun/?ref=byr8hexs&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
