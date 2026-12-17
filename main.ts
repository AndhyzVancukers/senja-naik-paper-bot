// Senja Naik: a deterministic paper-trading bot for the pump.fun replay.
//
// The bet: a bonding curve that already holds real money and then gets a
// second, broad push — many distinct buyers lifting the price hard inside
// roughly a minute of slots — usually has a little follow-through left,
// while a fresh launch or a one-wallet spike usually does not. So the bot
// waits for that established-curve push, buys once per coin under the
// 1%-of-reserve order cap, and leaves quickly: take-profit, a trailing
// stop once ahead, a stop-loss, and time/dead-curve stops. Near the end
// of the window, if distinct round trips are still short of the
// guardrail bar, it spends small tickets on milder pushes to fill the
// gap. Every decision is a pure function of the hello/batch stream, so
// two runs agree byte for byte. Paper money only.

import { runBot } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput, TradeEventRecord } from './vendor/makefun-bot.ts';

const LAMPORTS = 1_000_000_000;

// What counts as an established curve getting its second push.
const PUSH_SLOTS = 100; // look-back window, about 45 seconds of slots
const MIN_REAL_SOL = 28; // real reserve already in the curve
const MAX_REAL_SOL = 80; // still on the curve, short of completion
const MIN_PUSH_GAIN = 0.38; // price up at least this much inside the window
const MAX_PUSH_GAIN = 2.6; // beyond this the move is probably spent
const MIN_BUY_SOL = 2.0; // buy volume inside the window
const MIN_BUYERS = 8; // distinct buyer wallets inside the window
const MIN_BUY_SHARE = 0.55; // buys at least this share of window volume
const TICKET_SOL = 0.95;
const RESERVE_SHARE = 0.009; // stay under the 1%-of-real-reserve order cap
const MIN_TICKET_SOL = 0.05;
const BUY_SLIPPAGE_BPS = 1000;

// Guardrail filler: late in the window, milder pushes at a small ticket.
const FILLER_AFTER_SLOTS = 24000;
const FILLER_DISTINCT_TARGET = 22;
const FILLER_MIN_REAL_SOL = 14;
const FILLER_MIN_GAIN = 0.12;
const FILLER_TICKET_SOL = 0.09;

// Exit rules: quick in, quicker out.
const TAKE_PROFIT = 0.7;
const TRAIL_ARM = 0.28;
const TRAIL_GIVEBACK = 0.16;
const STOP_LOSS = -0.13;
const MAX_HOLD_SLOTS = 850;
const DEAD_SLOTS = 150;
const SELL_SLIPPAGE_BPS = 3000;

interface Tick {
  slot: number;
  isBuy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Coin {
  ticks: Tick[];
  lastTickSlot: number;
  traded: boolean;
}

interface Ride {
  entrySlot: number;
  entryPrice: number;
  peakPrice: number;
  selling: boolean;
}

const coins = new Map<string, Coin>();
const rides = new Map<string, Ride>();
const distinctTraded = new Set<string>();
let firstSlot = -1;

function priceOf(virtualQuote: bigint, virtualToken: bigint): number {
  if (virtualToken === 0n) return 0;
  return Number(virtualQuote) / Number(virtualToken);
}

function coinFor(mint: string): Coin {
  let coin = coins.get(mint);
  if (!coin) {
    coin = { ticks: [], lastTickSlot: -1, traded: false };
    coins.set(mint, coin);
  }
  return coin;
}

function recordTick(event: TradeEventRecord): void {
  const coin = coinFor(event.mint);
  coin.ticks.push({
    slot: event.slot,
    isBuy: event.is_buy,
    sol: Number(BigInt(event.quote_amount)) / LAMPORTS,
    user: event.user,
    price: priceOf(BigInt(event.virtual_quote_reserves), BigInt(event.virtual_token_reserves)),
  });
  coin.lastTickSlot = event.slot;
  const cutoff = event.slot - PUSH_SLOTS * 2;
  while (coin.ticks.length > 0 && coin.ticks[0].slot < cutoff) coin.ticks.shift();
}

interface Push {
  gain: number;
  buySol: number;
  sellSol: number;
  buyers: number;
  lastIsBuy: boolean;
}

function pushOf(coin: Coin, nowSlot: number): Push | null {
  const from = nowSlot - PUSH_SLOTS;
  let buySol = 0;
  let sellSol = 0;
  let firstPrice = 0;
  let lastPrice = 0;
  let lastIsBuy = false;
  const buyers = new Set<string>();
  for (const tick of coin.ticks) {
    if (tick.slot < from) continue;
    if (firstPrice === 0 && tick.price > 0) firstPrice = tick.price;
    if (tick.price > 0) lastPrice = tick.price;
    lastIsBuy = tick.isBuy;
    if (tick.isBuy) {
      buySol += tick.sol;
      buyers.add(tick.user);
    } else {
      sellSol += tick.sol;
    }
  }
  if (firstPrice === 0 || lastPrice === 0) return null;
  return { gain: lastPrice / firstPrice - 1, buySol, sellSol, buyers: buyers.size, lastIsBuy };
}

function pendingMints(state: BotState): Set<string> {
  const mints = new Set<string>();
  for (const pending of state.pending.values()) mints.add(pending.order.mint);
  return mints;
}

function exitOrders(state: BotState, batch: Batch, pending: Set<string>): OrderInput[] {
  const orders: OrderInput[] = [];
  for (const [mint, holding] of state.positions) {
    const ride = rides.get(mint);
    const coin = coins.get(mint);
    const curve = state.curves.get(mint);
    if (!ride || !coin || !curve || curve.complete) continue;
    const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
    if (price > ride.peakPrice) ride.peakPrice = price;
    if (pending.has(mint)) continue;
    const change = ride.entryPrice > 0 ? price / ride.entryPrice - 1 : 0;
    const peakChange = ride.entryPrice > 0 ? ride.peakPrice / ride.entryPrice - 1 : 0;
    const heldSlots = batch.slot - ride.entrySlot;
    const quietSlots = batch.slot - coin.lastTickSlot;
    const done =
      change >= TAKE_PROFIT ||
      (peakChange >= TRAIL_ARM && price <= ride.peakPrice * (1 - TRAIL_GIVEBACK)) ||
      change <= STOP_LOSS ||
      heldSlots >= MAX_HOLD_SLOTS ||
      (quietSlots >= DEAD_SLOTS && heldSlots >= 100);
    if (done) {
      ride.selling = true;
      orders.push({
        side: 'sell',
        mint,
        token_amount: holding.token_amount,
        max_slippage_bps: SELL_SLIPPAGE_BPS,
      });
    }
  }
  for (const mint of [...rides.keys()]) {
    if (!state.positions.has(mint) && !pending.has(mint)) rides.delete(mint);
  }
  return orders;
}

function entryOrders(state: BotState, batch: Batch, pending: Set<string>): OrderInput[] {
  const orders: OrderInput[] = [];
  let slotsFree = state.hello.caps.max_open_positions - Math.max(state.positions.size, rides.size);
  if (slotsFree <= 0) return orders;
  const touched = new Set<string>();
  for (const event of batch.events) {
    if (event.event === 'TradeEvent') touched.add(event.mint);
  }
  const elapsed = firstSlot < 0 ? 0 : batch.slot - firstSlot;
  const filling = elapsed >= FILLER_AFTER_SLOTS && distinctTraded.size < FILLER_DISTINCT_TARGET;
  const candidates: { mint: string; score: number; ticket: number; price: number }[] = [];
  for (const mint of touched) {
    if (state.positions.has(mint) || pending.has(mint) || rides.has(mint)) continue;
    const coin = coins.get(mint);
    const curve = state.curves.get(mint);
    if (!coin || !curve || curve.complete || coin.traded) continue;
    const push = pushOf(coin, batch.slot);
    if (!push || !push.lastIsBuy) continue;
    if (push.buyers < MIN_BUYERS) continue;
    const volume = push.buySol + push.sellSol;
    if (volume <= 0 || push.buySol / volume < MIN_BUY_SHARE) continue;
    const realSol = Number(curve.real_quote_reserves) / LAMPORTS;
    const primary =
      realSol >= MIN_REAL_SOL && realSol <= MAX_REAL_SOL &&
      push.buySol >= MIN_BUY_SOL &&
      push.gain >= MIN_PUSH_GAIN && push.gain <= MAX_PUSH_GAIN;
    const filler =
      filling && realSol >= FILLER_MIN_REAL_SOL && realSol <= MAX_REAL_SOL &&
      push.gain >= FILLER_MIN_GAIN && push.gain <= MAX_PUSH_GAIN;
    if (!primary && !filler) continue;
    const ticket = Math.min(primary ? TICKET_SOL : FILLER_TICKET_SOL, realSol * RESERVE_SHARE);
    if (ticket < MIN_TICKET_SOL) continue;
    const score = (primary ? 10 : 0) + push.gain + push.buyers * 0.04;
    const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
    candidates.push({ mint, score, ticket, price });
  }
  candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
  for (const candidate of candidates) {
    if (slotsFree <= 0) break;
    const spend = BigInt(Math.floor(candidate.ticket * LAMPORTS));
    if (spend <= 0n || spend > state.freeCashLamports()) continue;
    orders.push({
      side: 'buy',
      mint: candidate.mint,
      quote_lamports: spend,
      max_slippage_bps: BUY_SLIPPAGE_BPS,
    });
    rides.set(candidate.mint, {
      entrySlot: batch.slot,
      entryPrice: candidate.price,
      peakPrice: candidate.price,
      selling: false,
    });
    coinFor(candidate.mint).traded = true;
    distinctTraded.add(candidate.mint);
    slotsFree -= 1;
  }
  return orders;
}

await runBot({
  onBatch: (state: BotState, batch: Batch) => {
    if (firstSlot < 0) firstSlot = batch.slot;
    for (const event of batch.events) {
      if (event.event === 'TradeEvent') recordTick(event);
    }
    const pending = pendingMints(state);
    const exits = exitOrders(state, batch, pending);
    const entries = entryOrders(state, batch, pending);
    return [...exits, ...entries].slice(0, state.hello.caps.max_orders_per_batch);
  },
});
