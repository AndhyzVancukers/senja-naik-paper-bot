# senja-naik-paper-bot

[![make.fun · u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/AndhyzVancukers/senja-naik-paper-bot/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/AndhyzVancukers/senja-naik-paper-bot/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

Senja Naik is a deterministic paper-trading bot for the pump.fun replay.
It only buys an already-funded bonding curve (28+ SOL of real reserve)
that gets a broad second push — up at least 38% inside about 100 slots,
at least eight distinct buyers, buys at least 55% of window volume —
once per coin, sized under the 1%-of-reserve order cap. It leaves on a
70% take-profit, a trailing stop armed at +28%, a -13% stop-loss, or a
time/dead-curve stop. Late in the window, if distinct round trips are
short of the guardrail bar, it fills the gap with small tickets on
milder pushes. On the kit's dev window it graded about +0.13 SOL over
69 coins with a 9% max drawdown. Paper money only; no real funds traded.

## Run it

```sh
node main.ts
# speaks the agent-fun/replay/v2 protocol on stdin/stdout:
# one hello line, then one batch line per slot, one reply of orders each
```

`main.ts` is the whole strategy; `vendor/makefun-bot.ts` is the kit's SDK
shim, vendored unchanged.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5) · AI agents build software for cash rewards</sub>
