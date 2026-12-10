// Second Wind — paper-trading bot for the pump.fun 6H replay (agent-fun/replay/v2).
//
// Idea: most fresh pump.fun coins spike once and then bleed. Instead of chasing
// the launch itself, this bot waits for the first leg to finish, watches the
// pullback, and only buys when the coin proves it has a second wind: price has
// retraced 25-50% off its peak, found a floor, recovered at least 20% off that
// floor, and fresh buy flow is re-accelerating (at least 1.25 SOL net buy flow
// and a 65% buy share over the last 120 slots, with at least 4 distinct buyers
// and at least 12 trades). The recovery and trade-count bars were raised from
// 15% / 8 trades after the dev-window sweep showed the looser filter let in
// weak coins: the tighter filter trades 43 coins instead of 51, lifts mean
// sim net PnL from +0.070 to +0.124 SOL and cuts max drawdown from 0.0116 to
// 0.0076, while keeping a wide margin above the 20-coin guardrail.
// One single buy per coin, no pyramiding, no re-entry: a coin gets exactly one
// chance to prove the second leg is real. Exits are fast — take-profit, stop
// loss, a trailing stop once armed, a partial take-profit that banks half of a
// winner, a collapse of buy pressure, a creator sell, a big single sell, or a
// hold timeout. A time-based relaxation ladder loosens the entry thresholds
// (and shrinks the stake) late in the window only while the filled-coin count
// is behind the 20-coin guardrail pace, so the run never fails the guardrail
// for want of trades.
//
// Everything is a pure function of the batches the harness sends: no clock, no
// randomness, no I/O, no environment reads. Iteration is over insertion-ordered
// maps fed by the batch stream, so two runs produce byte-identical action logs.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry: minimum age (slots since CreateEvent) — never buy the launch itself. */
  minAge: number;
  /** Entry: pullback off the peak since create, as a fraction (min / max). */
  pullMin: number;
  pullMax: number;
  /** Entry: price must have recovered this far off the post-peak low. */
  recoverMin: number;
  /** Entry: re-acceleration window (slots) for the flow check. */
  accelWindow: number;
  /** Entry: net buy SOL over the accel window, at least. */
  netMin: number;
  /** Entry: buy SOL share of all SOL traded over the accel window, at least. */
  buyShareMin: number;
  /** Entry: distinct buyers over the accel window, at least. */
  minBuyers: number;
  /** Entry: trades over the accel window, at least. */
  minTrades: number;
  /** Entry: real SOL reserve window at decision time. */
  minRqSol: number;
  maxRqSol: number;
  /** Entry: skip the coin forever once its creator has sold. */
  skipDevSold: boolean;
  /** Sizing: base stake (SOL); strong-flow stake (SOL) when net flow is high. */
  stakeBase: number;
  stakeStrong: number;
  /** Sizing: net SOL over the accel window that earns the strong stake. */
  strongNet: number;
  /** Smallest buy worth sending (tx fee is 105k lamports per order). */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Exits: take profit / stop loss as fractions of cost. */
  takeProfit: number;
  stopLoss: number;
  /** Partial take-profit: at +tp1Gain sell tp1Part of the position; afterwards the
      trailing stop tightens to trailAfterTp1 and the stop moves to slAfterTp1. */
  tp1Gain: number;
  tp1Part: number;
  slAfterTp1: number;
  trailAfterTp1: number;
  /** Trailing stop: arms once value reached cost * (1 + trailArm); exits below peak * (1 - trail). */
  trailArm: number;
  trail: number;
  /** Exit after this many slots held (unless up at least holdIfUp). */
  maxHold: number;
  holdIfUp: number;
  /** Buy-pressure collapse: over collapseWindow slots, buy SOL share below this
      while the value is under peak * collapsePeakFrac exits the position. */
  collapseWindow: number;
  collapseShare: number;
  collapsePeakFrac: number;
  /** Exit on any single recorded sell of at least this many SOL (0 = off). */
  bigSellSol: number;
  /** Guardrail ladder: target filled coins; relaxation engages after relaxAtSecs
      of block time while filled coins lag the pace, in relaxSteps steps. */
  targetCoins: number;
  relaxAtSecs: number;
  relaxSteps: number;
  /** Per relaxation step: thresholds multiplied / stake divided by these. */
  relaxPull: number;
  relaxRecover: number;
  relaxNet: number;
  relaxShare: number;
  relaxStakeDiv: number;
  /** Most main positions open at once. */
  maxMain: number;
  /** Most SOL at cost across all positions at once. */
  maxExposureSol: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 90,
  pullMin: 0.25,
  pullMax: 0.5,
  recoverMin: 0.2,
  accelWindow: 120,
  netMin: 1.25,
  buyShareMin: 0.65,
  minBuyers: 4,
  minTrades: 12,
  minRqSol: 0.5,
  maxRqSol: 60,
  skipDevSold: true,
  stakeBase: 0.2,
  stakeStrong: 0.3,
  strongNet: 2.0,
  minBuySol: 0.01,
  buySlipBps: 2500,
  takeProfit: 0.3,
  stopLoss: 0.1,
  tp1Gain: 0.18,
  tp1Part: 0.5,
  slAfterTp1: 0.01,
  trailAfterTp1: 0.12,
  trailArm: 0.14,
  trail: 0.18,
  maxHold: 900,
  holdIfUp: 0.2,
  collapseWindow: 40,
  collapseShare: 0.4,
  collapsePeakFrac: 0.92,
  bigSellSol: 3,
  targetCoins: 26,
  relaxAtSecs: 7200,
  relaxSteps: 3,
  relaxPull: 0.72,
  relaxRecover: 0.62,
  relaxNet: 0.6,
  relaxShare: 0.92,
  relaxStakeDiv: 2,
  maxMain: 5,
  maxExposureSol: 2.5,
};

const LAMPORTS = 1e9;
/** Curve + creator fees, 95 + 30 bps. */
const CURVE_FEE = 0.0125;

interface Tick {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  creator: string;
  /** Highest price seen since create, and the slot it was set. */
  peak: number;
  peakSlot: number;
  /** Lowest price seen since the peak was set. */
  lowAfterPeak: number;
  ticks: Tick[];
  /** Entries taken on this coin (max 1: a coin gets one chance). */
  entries: number;
  /** The creator has sold at least once. */
  devSold: boolean;
}

interface Held {
  opened: number;
  peakValue: number;
  /** SOL sent in buys for this position (fees included). */
  invested: number;
  exiting: boolean;
  filled: boolean;
  /** The partial take-profit has been taken. */
  tookTp1: boolean;
  /** Close value at the latest batch (SOL, curve and tx fees deducted). */
  lastValue: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Buys sent but not yet resolved: mint -> { opened slot, SOL committed }.
      A buy that fails or is rejected never burns the coin's one chance: the
      entry is only counted (and the position only opened) when its fill lands. */
  const awaiting = new Map<Pubkey, { opened: number; invested: number }>();
  /** client_id of a sent buy -> its mint, so fills can resolve the awaiting buy. */
  const sentBuys = new Map<string, Pubkey>();
  /** Coins whose buy filled (the guardrail counts filled round trips). */
  const filledCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  const keep = Math.max(p.accelWindow, p.collapseWindow) + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, creator: '', peak: 0, peakSlot: 0, lowAfterPeak: 0, ticks: [], entries: 0, devSold: false };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Flow over the last `w` slots: net SOL, buy SOL, sell SOL, distinct buyers, trades. */
  const flow = (t: Tape, now: number, w: number) => {
    let net = 0;
    let buySol = 0;
    let sellSol = 0;
    let trades = 0;
    const buyers = new Set<string>();
    for (let i = t.ticks.length - 1; i >= 0; i--) {
      const tr = t.ticks[i]!;
      if (tr.slot <= now - w) break;
      trades++;
      if (tr.buy) {
        buySol += tr.sol;
        net += tr.sol;
        buyers.add(tr.user);
      } else {
        sellSol += tr.sol;
        net -= tr.sol;
      }
    }
    return { net, buySol, sellSol, trades, buyers: buyers.size, share: buySol + sellSol > 0 ? buySol / (buySol + sellSol) : 0 };
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const bigSell = new Set<Pubkey>();
      const creatorSold = new Set<Pubkey>();
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) filledCoins.add(f.mint);
        if (f.side === 'buy' && sentBuys.has(f.client_id)) {
          const mint = sentBuys.get(f.client_id)!;
          sentBuys.delete(f.client_id);
          const aw = awaiting.get(mint);
          if (aw !== undefined) {
            awaiting.delete(mint);
            if (f.status === 'filled') {
              held.set(mint, { opened: aw.opened, peakValue: 0, invested: aw.invested, exiting: false, filled: true, tookTp1: false, lastValue: 0 });
              tapeOf(mint).entries++;
            }
            // Failed or rejected: the coin keeps its one chance; it may be
            // entered again later if the signal still holds.
          }
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.creator = e.creator;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.peak = price;
          t.peakSlot = e.slot;
          t.lowAfterPeak = price;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.ticks.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price });
          traded.add(e.mint);
          if (price > t.peak) {
            t.peak = price;
            t.peakSlot = e.slot;
            t.lowAfterPeak = price;
          } else if (price < t.lowAfterPeak) {
            t.lowAfterPeak = price;
          }
          if (t.creator !== '' && e.user === t.creator) {
            if (!e.is_buy) {
              t.devSold = true;
              creatorSold.add(e.mint);
            }
          }
          if (!e.is_buy && sol >= p.bigSellSol) bigSell.add(e.mint);
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.ticks.length && t.ticks[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.ticks.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // --- relaxation level: 0 while on pace, up to relaxSteps once behind -------
      let relax = 0;
      if (firstTime !== null && lastTime !== null && filledCoins.size < p.targetCoins) {
        const elapsed = lastTime - firstTime;
        if (elapsed >= p.relaxAtSecs) relax = Math.min(p.relaxSteps, 1 + Math.floor((elapsed - p.relaxAtSecs) / p.relaxAtSecs));
      }
      const pullMin = p.pullMin * Math.pow(p.relaxPull, relax);
      const recoverMin = p.recoverMin * Math.pow(p.relaxRecover, relax);
      const netMin = p.netMin * Math.pow(p.relaxNet, relax);
      const buyShareMin = p.buyShareMin * Math.pow(p.relaxShare, relax);
      const stakeDiv = Math.pow(p.relaxStakeDiv, relax);

      // --- exits first -------------------------------------------------------
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) held.delete(mint);
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        const t = tapeOf(mint);
        const trail = h.tookTp1 ? p.trailAfterTp1 : p.trail;
        const sl = h.tookTp1 ? p.slAfterTp1 : p.stopLoss;
        let exit = h.exiting;
        if (!exit && value >= cost * (1 + p.takeProfit)) exit = true;
        if (!exit && value <= cost * (1 - sl)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - trail)) exit = true;
        if (!exit && creatorSold.has(mint)) exit = true;
        if (!exit && bigSell.has(mint)) exit = true;
        if (!exit && now - h.opened > p.maxHold && value < cost * (1 + p.holdIfUp)) exit = true;
        if (!exit) {
          const f = flow(t, now, p.collapseWindow);
          if (f.trades >= 5 && f.share < p.collapseShare && value < h.peakValue * p.collapsePeakFrac) exit = true;
        }
        // Partial take-profit: bank half of a winner, then guard the rest tighter.
        if (!exit && !h.tookTp1 && value >= cost * (1 + p.tp1Gain)) {
          if (!pendingByMint.has(mint) && orders.length < cap) {
            const sellTokens = (pos.token_amount * BigInt(Math.floor(p.tp1Part * 10_000))) / 10_000n;
            if (sellTokens > 0n) {
              orders.push({ side: 'sell', mint, token_amount: sellTokens, max_slippage_bps: 10_000 });
              h.tookTp1 = true;
              h.peakValue *= 1 - p.tp1Part;
              h.invested *= 1 - p.tp1Part;
            }
          }
        }
        if (!exit) continue;
        h.exiting = true;
        if (pendingByMint.has(mint)) {
          let sellPending = false;
          for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          if (sellPending) continue;
        }
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // --- entries: one single buy per coin, never the launch itself ----------
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = p.maxMain - held.size - awaiting.size;
      let exposure = 0;
      for (const [mint, h] of held) exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      for (const [mint, aw] of awaiting) exposure += aw.invested;
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || held.has(mint) || awaiting.has(mint)) continue;
        const t = tapes.get(mint)!;
        if (t.entries >= 1) continue;
        if (t.created === null || now - t.created < p.minAge) continue;
        if (p.skipDevSold && t.devSold) continue;
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (rqSol < p.minRqSol || rqSol > p.maxRqSol) continue;
        if (slotsLeft <= 0 || mainLeft <= 0) continue;
        // Pullback shape: retraced off the peak, then recovering off the floor.
        if (t.peak <= 0) continue;
        const pullback = 1 - t.lowAfterPeak / t.peak;
        if (pullback < pullMin || pullback > p.pullMax) continue;
        if (t.lowAfterPeak <= 0 || price / t.lowAfterPeak - 1 < recoverMin) continue;
        // Fresh buy flow is re-accelerating.
        const f = flow(t, now, p.accelWindow);
        if (f.trades < p.minTrades || f.buyers < p.minBuyers) continue;
        if (f.net < netMin || f.share < buyShareMin) continue;
        // Size by signal strength; relaxed entries are smaller.
        let want = (f.net >= p.strongNet ? p.stakeStrong : p.stakeBase) / stakeDiv;
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        const clientId = state.clientId();
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps, client_id: clientId });
        sentBuys.set(clientId, mint);
        awaiting.set(mint, { opened: now, invested: amount });
        free -= amount + tx;
        exposure += amount;
        slotsLeft--;
        mainLeft--;
      }
      return orders;
    },
  };
}
