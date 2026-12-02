// Stocks 24h equal-weight rebalance bot: long-only, 1-minute bars,
// NVDAX / QQQX / SPYX / TSLAX vs USDC.
// Strategy:
//  - Start: buy $250 of each of the 4 symbols (equal weight, $1,000 total).
//  - Every 20 bars: rebalance back to equal weight (equity / 4 per symbol).
//    Sells go out on the rebalance bar; buys go out on the next bar, since
//    sell proceeds only land at the next open. Only differences of at least
//    $1.10 are traded, as partial sells / sized buys.
//  - No position is ever fully closed by the bot; the window-end forced sale
//    closes everything. Max weight per symbol is 50% of equity (cap).
// Why this shape: in the dev window every active dip/momentum baseline lost
// $30-65 (fees are 10 bps + 5 bps slippage per fill, and NVDAX whipsaws),
// while buy-and-hold of all 4 made +$1.96 with only 4 trades. Rebalancing
// keeps the buy-and-hold drift and adds the >=20 trades the race requires,
// with tiny stakes per trade so fees stay small.
// grade-local (driver process) on the dev window: net PnL +$2.06, 36 trades,
// win rate 50%, max drawdown 1.47%, guardrails met (see README).
import { runBars, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const MAX_SLIPPAGE_BPS = 100;
const START_STAKE_UNITS = 250_000_000n; // $250 per symbol
const MIN_TRADE_UNITS = 1_100_000n; // $1.10, just above the $1 minimum notional so fills never round below it after fees/slippage
const REBALANCE_EVERY = 20;

let started = false;
let nextRebalance = -1;
let pendingBuys: { symbol: string; amount: bigint }[] | null = null;

function qtyForAmount(state: BarsState, symbol: string, amount: bigint): bigint {
  const s = state.symbols.get(symbol);
  const price = state.close(symbol);
  if (s === undefined || price === null || price === 0n) return 0n;
  return (amount * 10n ** BigInt(s.qty_scale + s.price_scale)) / (price * 10n ** BigInt(state.hello.capital.quote_scale));
}

await runBars({
  onBatch(state: BarsState) {
    if (state.warmingUp) return [];

    const symbols = state.hello.symbols.map((s) => s.symbol);

    // Buys queued from a rebalance bar whose sells have now filled.
    if (pendingBuys !== null) {
      const queued = pendingBuys;
      pendingBuys = null;
      const orders: BuyInput[] = [];
      for (const { symbol, amount } of queued) {
        let spend = amount;
        if (spend > state.cash) spend = state.cash;
        const room = state.weightRoom(symbol);
        if (spend > room) spend = room;
        if (spend < MIN_TRADE_UNITS) continue;
        orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
      return orders;
    }

    // First tradeable batch: equal-weight entry.
    if (!started) {
      started = true;
      nextRebalance = state.seq + REBALANCE_EVERY;
      const orders: BuyInput[] = [];
      for (const symbol of symbols) {
        let spend = START_STAKE_UNITS;
        if (spend > state.cash) spend = state.cash;
        const room = state.weightRoom(symbol);
        if (spend > room) spend = room;
        if (spend < MIN_TRADE_UNITS) continue;
        orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
      return orders;
    }

    if (state.seq < nextRebalance) return [];
    nextRebalance = state.seq + REBALANCE_EVERY;

    const target = state.equity / BigInt(symbols.length);
    const sells: SellInput[] = [];
    const buys: { symbol: string; amount: bigint }[] = [];
    for (const symbol of symbols) {
      const held = state.positions.get(symbol);
      const val = held === undefined ? 0n : state.value(symbol, held.qty);
      const diff = target - val;
      if (diff < -MIN_TRADE_UNITS) {
        const amount = -diff;
        const qty = qtyForAmount(state, symbol, amount);
        if (held !== undefined && qty > 0n && qty <= held.qty) {
          sells.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      } else if (diff > MIN_TRADE_UNITS) {
        buys.push({ symbol, amount: diff });
      }
    }
    if (sells.length === 0) {
      // No sells: buys can go out on this bar.
      const orders: OrderInput[] = [];
      for (const { symbol, amount } of buys) {
        let spend = amount;
        if (spend > state.cash) spend = state.cash;
        const room = state.weightRoom(symbol);
        if (spend > room) spend = room;
        if (spend < MIN_TRADE_UNITS) continue;
        orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
      return orders;
    }
    pendingBuys = buys;
    return sells;
  },
});
