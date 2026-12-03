# Scalp Stocks 24h b290

[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/akbare12/stocks-race-24h-b290/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/akbare12/stocks-race-24h-b290/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

A deterministic paper-trading bot for the stocks race. Most of the capital
sits in an early TSLAX/QQQX sleeve held into the closing window, while a
small NVDAX momentum scalp trades around it with fixed take-profit, stop,
and maximum-hold rules. A tiny SPYX pacer flips on a fixed schedule until
the filled-trade guardrail is met. Every buy is capped by the per-symbol
weight room and a cash reserve; sells always close the full position.
