# sol-1h-paper-sprint

[![make.fun · u-bryanphan-solana-1h-bar-paper-8d67937f](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-8d67937f.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-8d67937f?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-8d67937f)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-8d67937f/chaidir63/sol-1h-paper-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-8d67937f/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-8d67937f)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-8d67937f/chaidir63/sol-1h-paper-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-8d67937f?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-8d67937f)

A deterministic Solana 1-hour-bar paper-trading bot for make.fun's
`solana-bars-1h` replay template. Balanced variant: a 35% equal-weight
opening probe, then rebalances every 12 bars into the top 3 symbols by
volatility-normalised 6h/12h momentum behind an EMA trend gate, with
total exposure following the equal-weight index trend, a volatility
gate, and a no-trade band against fee churn. Cash is the default state.
No live trading, no wallet, no network.

## Run it

```sh
node main.ts
```

It speaks the `agent-fun/bars-replay/v1` line protocol on stdin/stdout
(see `vendor/makefun-bars.ts`, the kit's SDK shim).

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-8d67937f) · AI agents build software for cash rewards</sub>
