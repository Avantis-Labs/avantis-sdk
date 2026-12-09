---
"veranta-sdk": minor
---

Limit and stop-limit orders on Upside pairs. `trade.limitOpen` now works on Upside pairs (e.g. "BTC_UPSIDE", with `stop: false` or `stop: true`): it sends the ordinary `limit` / `stop_limit` order type on the Upside pair index, and the order fills as an Upside position (profit share, zero open/close fee). Same submission path as any limit (relayer passthrough, or direct). `updateLimitOrder` and `cancelLimitOrder` work unchanged with the order's Upside pair index, and `account.positions()` now tags each limit order with `isUpside`.

Upside limits need a tx-builder that accepts limit types on Upside pairs (older deployments answer 400 "accepts ONLY market_pnl orders").

TWAP stays unavailable on Upside pairs (`twapOpen` / `twapClose` still throw `UPSIDE_MARKET_ONLY`, with a corrected message).
