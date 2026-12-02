# Stocks 24h equal-weight rebalance bot

Long-only tokenized-stock bot for the make.fun stocks race on 1-minute bars.
Symbols: NVDAX, QQQX, SPYX, TSLAX vs USDC.

Strategy:
- Start: buy $250 of each of the 4 symbols (equal weight, $1,000 total).
- Every 20 bars: rebalance back to equal weight (equity / 4 per symbol).
  Sells go out on the rebalance bar; buys go out on the next bar, since
  sell proceeds only land at the next open. Only differences of at least
  $1.10 are traded (just above the $1 minimum notional, so fills never
  round below it after fees/slippage), as partial sells / sized buys.
- No position is ever fully closed by the bot; the window-end forced sale
  closes everything. Max weight per symbol is 50% of equity (cap).

Why this shape: in the dev window every active dip/momentum baseline lost
$30-65 (fees are 10 bps + 5 bps slippage per fill, and NVDAX whipsaws),
while buy-and-hold of all 4 made +$1.96 with only 4 trades. Rebalancing
keeps the buy-and-hold drift and adds the >=20 trades the race requires,
with tiny stakes per trade so fees stay small.

Official grade-local on the published dev window (2026-12-01 12:00 to
2026-12-02 12:00 CST, 4 x 1,440 one-minute bars, no gaps), driver process:
net PnL +$2.06, 36 filled trades, win rate 50%, max drawdown 1.47%,
fees $2.05, 2x fees net PnL +$0.01, guardrails met, ranked yes.
(Baselines for comparison on the same window: buy-and-hold +$1.96 / 4 trades,
momentum -$36.40, rsi-bollinger -$31.87, ema-cross -$64.77, adx-momentum -$54.51.)

Entry: `main.ts` (Node 22), `vendor/makefun-bars.ts` is the kit SDK shim.
