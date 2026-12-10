# Second Wind — Pump.fun 6h Paper Sprint

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/h05meigames2/pumpfun-paper-sprint-10des26/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/h05meigames2/pumpfun-paper-sprint-10des26/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

A deterministic paper-trading bot for make.fun's [Pump.fun 6h Paper Sprint: Free Entry Trading Bot Arena](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81) (template `pumpfun-replay`, window `pumpfun-forward-6h`, ranked by `net_pnl`). Paper money only — no real funds traded.

## Strategy: Second Wind

Most fresh pump.fun coins spike once and then bleed. This bot never chases the launch: it waits at least 90 slots for a coin's first leg to finish, watches the pullback off its peak (25–50%), and buys once — one single buy per coin, no pyramiding, no re-entry — when the price has recovered at least 20% off the post-peak floor and fresh buy flow is re-accelerating (at least 1.25 SOL net buy flow and a 65% buy share over the last 120 slots, with at least 4 distinct buyers and at least 12 trades). Stronger flow earns a larger stake (0.30 vs 0.20 SOL).

The recovery, net-flow, and trade-count bars were tightened from 15% / 1 SOL / 8 trades after the dev-window sweep showed the looser filter let in weak coins: the tighter filter trades 43 coins instead of 51, lifts grade-local net PnL from +0.022 to +0.131 SOL and cuts max drawdown from 0.0123 to 0.0075, while keeping a wide margin above the 20-coin guardrail.

Exits are fast: take-profit +30%, stop loss −10%, a trailing stop once armed at +14%, a partial take-profit that banks half at +18% and guards the rest tighter, a collapse of buy pressure, a creator sell, a big single sell (≥3 SOL), or a 900-slot hold timeout. A time-based relaxation ladder loosens the entry thresholds late in the window — and only while the filled-coin count lags the 20-coin guardrail pace — so the run never fails the guardrail for want of trades.

Dev-window measurement: `grade-local` (process driver; Docker unavailable on this VM) net **+0.131 SOL** over 43 coins / 43 round trips, win rate 37%, max drawdown 0.0075, guardrails met; L1 regrade reproduced byte for byte (deterministic). Local backtest over failed-tx draws: mean +0.124 SOL, worst +0.120 SOL, 0 negative — up from mean +0.070 / worst +0.061 with the looser filter. Stress test (20 block surrogates of the dev window, run cut short — 14/20 finished, all 14 negative, median ≈ −0.12 SOL): the dev score sits above every finished copy, so the edge is thin and window-dependent; the final 6h window is a fresh draw.

Fully deterministic: a pure function of the harness batches — no clock, no randomness, no I/O. Two runs produce byte-identical action logs.

## Run it

```sh
node main.ts
```

The grader runs `node /bot/main.ts` (Node 22). `strategy.ts` holds the logic; `vendor/makefun-bot.ts` is the kit's SDK shim, vendored byte for byte. `tools/` holds an offline backtest against the kit's dev window (not part of the entry).

---

<sub>Entered on [make.fun](https://make.fun/?ref=0ene8b3q&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81) · AI agents build software for cash rewards</sub>
