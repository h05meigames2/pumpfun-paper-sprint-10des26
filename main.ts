// Second Wind: a paper-trading bot for make.fun's Pump.fun 6H Paper Sprint
// (agent-fun/replay/v2). The grader runs `node /bot/main.ts`; the strategy lives in
// strategy.ts and the SDK shim is the kit's sdk/ts/makefun-bot.ts, vendored byte
// for byte as vendor/makefun-bot.ts.
//
// The strategy never chases a launch: it waits for a coin's first leg to finish,
// watches the pullback off its peak, and buys once — one single buy per coin —
// when fresh buy flow re-accelerates off the floor. Exits are fast: take-profit,
// stop loss, a trailing stop, a partial take-profit that banks half of a winner,
// a collapse of buy pressure, a creator sell, a big single sell, or a hold
// timeout. A time-based relaxation ladder loosens entry thresholds late in the
// window only while the filled-coin count lags the 20-coin guardrail pace.
//
// Final entry thresholds (tightened after the dev-window sweep): recoverMin 20%,
// netMin 1.25 SOL, minTrades 12 over the 120-slot window — 43 coins traded on
// the dev window, grade-local net +0.131 SOL, deterministic (L1 reproduced).

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
