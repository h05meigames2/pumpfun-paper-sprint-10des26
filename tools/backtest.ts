// Offline backtest of strategy.ts on the kit's dev window with the local engine
// port (tools/sim.ts, copied from the kit's pilot baselines).
//
//   node tools/backtest.ts <kit dir> ['{"stakeBase":0.3}'] [--trips]
//
// Prints net PnL per fail key and the mean over 4 fail keys (the final window's
// failed-tx draw is secret), never a single lucky draw.

import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';

const kit = process.argv[2];
if (kit === undefined) {
  console.error('usage: node tools/backtest.ts <kit dir> [params json] [--trips]');
  process.exit(2);
}
const overrides = process.argv[3] !== undefined && process.argv[3].startsWith('{') ? (JSON.parse(process.argv[3]) as Partial<Params>) : {};
const ds = loadDataset(kit);
const hello = makeHello(phaseSeed('u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81', 'dev', ds.sha256));
const params = { ...DEFAULT_PARAMS, ...overrides };
const sol = (x: bigint) => (Number(x) / 1e9).toFixed(6);
const FAIL_KEYS = [11n, 22n, 33n, 44n];
let sum = 0;
let worst = Infinity;
let fills = Infinity;
let coins = Infinity;
let dd = 0;
let trips = 0;
let wins = 0;
let exBest = 0;
for (const fk of FAIL_KEYS) {
  const r = simulate(ds, hello, createStrategy(params), { failKey: fk });
  const net = Number(r.netPnl) / 1e9;
  sum += net;
  worst = Math.min(worst, net);
  fills = Math.min(fills, r.fills);
  coins = Math.min(coins, r.mints);
  dd = Math.max(dd, r.maxDrawdown);
  trips = r.trips.length;
  wins = r.trips.filter((t) => t.pnl > 0n).length;
  const best = r.trips.map((t) => Number(t.pnl) / 1e9).sort((a, b) => b - a)[0] ?? 0;
  exBest += net - best;
  console.log(`failKey ${fk}: net ${sol(r.netPnl)} SOL fills ${r.fills} coins ${r.mints} trips ${r.trips.length} wins ${r.trips.filter((t) => t.pnl > 0n).length} dd ${r.maxDrawdown.toFixed(4)} rejected ${r.rejected} ${JSON.stringify(r.rejectReasons)} failed ${r.failed}`);
}
console.log(`MEAN net ${(sum / FAIL_KEYS.length).toFixed(6)} SOL worst ${worst.toFixed(6)} exBest ${(exBest / FAIL_KEYS.length).toFixed(6)} fills>=${fills} coins>=${coins} trips ${trips} wins ${wins} dd ${dd.toFixed(4)}`);
if (process.argv.includes('--trips')) {
  const r = simulate(ds, hello, createStrategy(params), { failKey: 11n });
  for (const t of r.trips) console.log(t.mint, t.open, t.close - t.open, sol(t.pnl));
}
