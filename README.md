# Solana Washout Rider

Deterministic hourly trading bot for the make.fun Solana bars replay.
Bounty: [Hourly Solana Trading Bot Challenge (Dec 23)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-3554cf3e)

Strategy: causal washout-dip entries after a deep 24h drop that has stopped
falling, held up to 24h with take-profit and stop-loss exits; a momentum
sleeve that only joins a broad strong 12h advance in the top names; a small
activity basket late in the window if few trades have filled, so the
minimum-trade guardrail is met; and a drawdown cut that moves to cash.
Orders decided on a closed bar fill at the next bar open. No clock, no
randomness, no network.

[![make.fun](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-3554cf3e)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e/hioraeriska/solana-washout-rider-dec23/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-3554cf3e/leaderboard)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e/hioraeriska/solana-washout-rider-dec23/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-3554cf3e)
