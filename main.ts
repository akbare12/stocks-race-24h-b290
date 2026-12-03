// Scalp stocks bot b290, revised: a long sleeve carries the session while
// a small NVDAX momentum scalp and a tiny SPYX pacer add trades around it.
import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const MICRO = 1_000_000n;
const BUY_SLIP = 60;
const SELL_SLIP = 120;
const RESERVE = 42n * MICRO;

// Sleeve: $702 split 67/33, entered early and held to the closing window.
const SLEEVE_LEGS: Array<{ symbol: string; amount: bigint }> = [
  { symbol: 'TSLAX', amount: 470_340_000n },
  { symbol: 'QQQX', amount: 231_660_000n },
];
const SLEEVE_FIRST_BAR = 15;
const SLEEVE_LAST_TRY_BAR = 90;
const CLOSE_BAR = 1400;

// Scalp: $69 NVDAX on a 42 bps ten-bar momentum push.
const SCALP_SYMBOL = 'NVDAX';
const SCALP_SIZE = 69n * MICRO;
const SCALP_TRIGGER_BPS = 42n;
const SCALP_TAKE_BPS = 122n;
const SCALP_STOP_BPS = 92n;
const SCALP_MAX_HOLD = 120;
const SCALP_COOLDOWN = 41;
const SCALP_FIRST_BAR = 30;
const SCALP_LAST_BAR = 1350;

// Pacer: $6 SPYX flips until the filled-trade guardrail is comfortably met.
const PACER_SYMBOL = 'SPYX';
const PACER_SIZE = 6n * MICRO;
const PACER_FIRST_BAR = 120;
const PACER_EVERY = 45;
const PACER_UNTIL_FILLED = 26;

let filledTrades = 0;
let plannedSpend = 0n;
const nvdaCloses: bigint[] = [];
const sleeveStage = new Map<string, string>();
const sleeveExitPending = new Set<string>();
let scalpEntryBar = -10000;
let scalpLastEntryBar = -10000;
let scalpBuyPending = false;
let scalpSellPending = false;
let pacerHolding = false;
let pacerPending = false;

function lesserAmount(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

// Cap a buy by the per-symbol weight room (with headroom for the fill bar),
// by cash above the reserve, and by buys already planned in this batch.
function cappedBuy(state: BarsState, symbol: string, desired: bigint): bigint {
  const roomCap = (state.weightRoom(symbol) * 97n) / 100n;
  const cashCap = state.cash - RESERVE - plannedSpend;
  let amount = lesserAmount(desired, roomCap);
  amount = lesserAmount(amount, cashCap);
  return amount > 0n ? amount : 0n;
}

function pushBuy(
  orders: OrderInput[],
  state: BarsState,
  symbol: string,
  desired: bigint,
  clientId: string,
): bigint {
  const amount = cappedBuy(state, symbol, desired);
  if (amount <= 0n) return 0n;
  orders.push({
    side: 'buy',
    symbol,
    notional_quote_units: amount,
    max_slippage_bps: BUY_SLIP,
    client_id: clientId,
  });
  plannedSpend += amount;
  return amount;
}

function pushSellAll(
  orders: OrderInput[],
  state: BarsState,
  symbol: string,
  clientId: string,
): boolean {
  const qty = state.positions.get(symbol)?.qty ?? 0n;
  if (qty <= 0n) return false;
  orders.push({
    side: 'sell',
    symbol,
    qty,
    max_slippage_bps: SELL_SLIP,
    client_id: clientId,
  });
  return true;
}

function noteFills(batch: Batch, bar: number): void {
  for (const fill of batch.fills) {
    const filled = fill.status === 'filled';
    if (filled) filledTrades += 1;
    const id = fill.client_id;
    if (id.startsWith('sleeve-buy-')) {
      sleeveStage.set(fill.symbol, filled ? 'done' : 'todo');
    } else if (id.startsWith('sleeve-sell-')) {
      sleeveExitPending.delete(fill.symbol);
      if (filled) sleeveStage.set(fill.symbol, 'exited');
    } else if (id.startsWith('scalp-buy-')) {
      scalpBuyPending = false;
      if (!filled) scalpLastEntryBar = bar;
    } else if (id.startsWith('scalp-sell-')) {
      scalpSellPending = false;
      if (filled) scalpEntryBar = -10000;
    } else if (id.startsWith('pacer-buy-')) {
      pacerPending = false;
      if (filled) pacerHolding = true;
    } else if (id.startsWith('pacer-sell-')) {
      pacerPending = false;
      if (filled) pacerHolding = false;
    }
  }
}

function scalpGainBps(state: BarsState): bigint | null {
  const pos = state.positions.get(SCALP_SYMBOL);
  if (pos === undefined || pos.qty <= 0n || pos.cost <= 0n) return null;
  const worth = state.value(SCALP_SYMBOL, pos.qty);
  return ((worth - pos.cost) * 10000n) / pos.cost;
}

function momentumTriggered(): boolean {
  if (nvdaCloses.length <= 10) return false;
  const now = nvdaCloses[nvdaCloses.length - 1];
  const then = nvdaCloses[nvdaCloses.length - 11];
  if (then <= 0n) return false;
  return now * 10000n >= then * (10000n + SCALP_TRIGGER_BPS);
}

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  const bar = state.seq - state.warmupBars;
  plannedSpend = 0n;
  noteFills(batch, bar);

  for (const b of batch.bars) {
    if (b.symbol === SCALP_SYMBOL) {
      nvdaCloses.push(BigInt(b.c));
      if (nvdaCloses.length > 40) nvdaCloses.shift();
    }
  }

  const orders: OrderInput[] = [];

  if (bar >= CLOSE_BAR) {
    for (const leg of SLEEVE_LEGS) {
      if (sleeveExitPending.has(leg.symbol)) continue;
      if (pushSellAll(orders, state, leg.symbol, `sleeve-sell-${bar}-${leg.symbol}`)) {
        sleeveExitPending.add(leg.symbol);
      }
    }
    if (!scalpSellPending && pushSellAll(orders, state, SCALP_SYMBOL, `scalp-sell-${bar}`)) {
      scalpSellPending = true;
    }
    if (!pacerPending && pushSellAll(orders, state, PACER_SYMBOL, `pacer-sell-${bar}`)) {
      pacerPending = true;
    }
    return orders;
  }

  const scalpQty = state.positions.get(SCALP_SYMBOL)?.qty ?? 0n;
  if (scalpQty > 0n && !scalpSellPending) {
    const gain = scalpGainBps(state);
    const heldLongEnough = bar - scalpEntryBar >= SCALP_MAX_HOLD;
    if (
      heldLongEnough ||
      (gain !== null && (gain >= SCALP_TAKE_BPS || gain <= -SCALP_STOP_BPS))
    ) {
      if (pushSellAll(orders, state, SCALP_SYMBOL, `scalp-sell-${bar}`)) {
        scalpSellPending = true;
      }
    }
  }

  if (bar >= SLEEVE_FIRST_BAR && bar < SLEEVE_LAST_TRY_BAR) {
    for (const leg of SLEEVE_LEGS) {
      const stage = sleeveStage.get(leg.symbol) ?? 'todo';
      if (stage !== 'todo') continue;
      const spent = pushBuy(orders, state, leg.symbol, leg.amount, `sleeve-buy-${bar}-${leg.symbol}`);
      if (spent >= 20n * MICRO) sleeveStage.set(leg.symbol, 'pending');
      else if (spent > 0n) {
        orders.pop();
        plannedSpend -= spent;
      }
    }
  }

  const scalpFlat = scalpQty <= 0n && !scalpBuyPending && !scalpSellPending;
  if (
    scalpFlat &&
    bar >= SCALP_FIRST_BAR &&
    bar <= SCALP_LAST_BAR &&
    bar - scalpLastEntryBar >= SCALP_COOLDOWN &&
    momentumTriggered() &&
    cappedBuy(state, SCALP_SYMBOL, SCALP_SIZE) >= SCALP_SIZE
  ) {
    const spent = pushBuy(orders, state, SCALP_SYMBOL, SCALP_SIZE, `scalp-buy-${bar}`);
    if (spent >= SCALP_SIZE) {
      scalpBuyPending = true;
      scalpEntryBar = bar;
      scalpLastEntryBar = bar;
    }
  }

  if (
    filledTrades < PACER_UNTIL_FILLED &&
    bar >= PACER_FIRST_BAR &&
    bar % PACER_EVERY === 0 &&
    !pacerPending
  ) {
    const pacerQty = state.positions.get(PACER_SYMBOL)?.qty ?? 0n;
    if (pacerHolding || pacerQty > 0n) {
      if (pushSellAll(orders, state, PACER_SYMBOL, `pacer-sell-${bar}`)) {
        pacerPending = true;
      } else {
        pacerHolding = false;
      }
    } else if (cappedBuy(state, PACER_SYMBOL, PACER_SIZE) >= PACER_SIZE) {
      const spent = pushBuy(orders, state, PACER_SYMBOL, PACER_SIZE, `pacer-buy-${bar}`);
      if (spent >= PACER_SIZE) pacerPending = true;
    }
  }

  return orders;
}

void runBars({ onBatch });
