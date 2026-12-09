# veranta-sdk

## 0.4.0

### Minor Changes

- 153f75f: Limit and stop-limit orders on Upside pairs. `trade.limitOpen` now works on Upside pairs (e.g. "BTC_UPSIDE", with `stop: false` or `stop: true`): it sends the ordinary `limit` / `stop_limit` order type on the Upside pair index, and the order fills as an Upside position (profit share, zero open/close fee). Same submission path as any limit (relayer passthrough, or direct). `updateLimitOrder` and `cancelLimitOrder` work unchanged with the order's Upside pair index, and `account.positions()` now tags each limit order with `isUpside`.

  Upside limits need a tx-builder that accepts limit types on Upside pairs (older deployments answer 400 "accepts ONLY market_pnl orders").

  TWAP stays unavailable on Upside pairs (`twapOpen` / `twapClose` still throw `UPSIDE_MARKET_ONLY`, with a corrected message).

## 0.3.2

### Patch Changes

- 1f75998: Base Denim (mainnet 2026-11-05 18:00 UTC: a block every 200 ms, no Flashblocks):

  - `waitForReceipt` on the RPC client polls every 250 ms by default (was 1 s); the third argument `pollMs` still overrides it. `useSessionKey().enable()` polls the new delegation every 500 ms (was 2 s).
  - The `ExecutionConfirmedInFlashblock` order event is deprecated: Flashblocks are gone, so it is never emitted again. `OrderEventStream` still forwards it should one ever arrive; wait for `OrderFilled` or `OrderCanceled`.
  - Docs: the `pending` block tag still works but no longer means preconfirmed (nonce reads are unchanged). A position's whole-second `Trade.timestamp` can now be shared by a close and a reopen of the same slot inside one second, so re-request intents bound to it (`closeTrade`, `closeTradeCoin`, `partialTpSl`) after any same-second change.

## 0.3.1

### Patch Changes

- `new Veranta({ env })` reads the `VERANTA_*` settings (network, endpoint overrides, RPC, keys, builder code) from the given map instead of `process.env`, so one process can build clients for several networks with per network variables; an empty object isolates a client from the process environment.

## 0.3.0

### Minor Changes

- `compute.netPnl` and `compute.positionNetPnl` charge the close fee on the leveraged position by default, as the contract does. The previous behaviour, the web app's estimate that adds the gross PnL to the fee base, is available with `closeFeeBase: "notional_plus_pnl"`. Net PnL figures move by the gross PnL times the close fee rate.

### Patch Changes

- `compute.pairCloseMakerTakerFeeP` clamps the closed coin size to the closing side's open interest before blending the maker and taker rates, matching `PairStorageExtension.pairCloseFeeP` on chain.

## 0.2.1

### Patch Changes

- `new Veranta({ fetch })` accepts a custom fetch function that is used for every HTTP call the SDK makes: route requests through a proxy, add headers for a private gateway, or record requests in tests.
- `markets.spread()` sends `leverage10` when a leverage is given, so the risk engine can apply the pair's leverage-tiered spread cap instead of the flat cap.
- Testnet defaults move to the Veranta domain: RPC `https://devnet-rpc.veranta.xyz` (websocket `wss://devnet-wsrpc.veranta.xyz`) and explorer `https://devnet-explorer.veranta.xyz`. Explicit `rpcUrl` overrides keep working.

## 0.2.0

### Minor Changes

- 5158525: - New `veranta-sdk/kms` entry point (Node only, optional peer
  `@aws-sdk/client-kms`): `KmsSigner` / `kmsAccount` sign EIP-712 intents,
  EIP-1559 transactions and EIP-7702 authorizations with an AWS KMS key, the
  Python SDK's `KmsSigner` twin. `examples/22_kms_signer.ts` shows the flow.
  - Builder codes: refuse builder-fee orders on signers that cannot sign
    EIP-7702 authorizations (browser wallets without a session key) instead of
    silently relaying a fee-less wallet transaction; new `useApproveBuilderFees`
    and `useBuilderFeeAllowance` React hooks; builder-code unit suite
    (`tests/builderCodes.test.ts`) mirroring the Python SDK's; README /
    AGENTS.md / llms.txt builder-code documentation.
- ca93c7a: Initial release: isomorphic viem core with full Python SDK parity (trading,
  account, markets, info, referral, LP, compute, streams, MM fast path) and
  `veranta-sdk/react` hooks (provider, live prices, positions, trading
  mutations with SSE lifecycle, one-click-trading session keys,
  permit-gasless approvals).
- 5158525: Avantis is now Veranta. Package `avantis-sdk` -> `veranta-sdk` (entry points
  `veranta-sdk`, `veranta-sdk/react`, `veranta-sdk/kms`); `Avantis` ->
  `Veranta`, `AvantisSigner` -> `VerantaSigner`, `AvantisProvider` ->
  `VerantaProvider`, `useAvantis` -> `useVeranta`, `avantisKeys` ->
  `verantaKeys`, `AvantisError` -> `VerantaError`; env vars `AVANTIS_*` ->
  `VERANTA_*` (old names still read with a console warning); default service
  hosts `*.avantisfi.com` -> `*.veranta.xyz` (the testnet RPC and explorer stay on
  `avantisfi.com` for now); DelegateReq intents carry the
  Veranta Terms-of-Service text (contracts accept both). The EIP-712 domain name
  stays `AvantisTrading` (on-chain constant).

## 0.1.0

Initial release: full-parity TypeScript port of the Python
veranta-sdk.

- Isomorphic core (`veranta-sdk`): trade / account / markets / info /
  referral / lp namespaces, compute math, price + order streams, local
  intent builder (MM fast path).
- Signing: EIP-712 intents with a mandatory digest assert; 17 intent kinds
  proven by the shared golden-vector suite; EIP-7702 (Gelato ERC-7821)
  encoder byte-identical to @gelatocloud/gasless.
- Execution: batched-market SSE with tracking-id replay, blitz relayer,
  core price-triggers, twap-app, direct RPC, capability-aware wallet
  fallback for browser signers.
- React (`veranta-sdk/react`): VerantaProvider, live price hook (shared
  Lazer SSE running in a Web Worker by default, main-thread fallback),
  positions/history/allowance queries, trading mutations with lifecycle
  events, `useSessionKey` one-click trading, permit-gasless USDC
  approvals, builder-code hooks.
- Testnet: `fundTestnetWallet` dev faucet, auto-defaulted fork RPC,
  zero-setup quickstart (examples/00) and a live e2e suite
  (`pnpm test:e2e`) covering approve -> open -> TP -> close on staging.
