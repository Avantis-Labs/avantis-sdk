/**
 * Limit / stop-limit orders on Upside pairs.
 *
 * The contracts accept the ordinary limit types (`_type` 2 limit, 1
 * stop_limit) on an Upside pair index and fill them as Upside positions.
 * The SDK treats them like a limit on any other pair: same request
 * body, no forced skipValidation, no extra local checks (the tx-builder
 * validates server side).
 */

import type { Address, Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Veranta, type VerantaOptions } from "../src/client.js";
import { ValidationError } from "../src/errors.js";

const TXB = "https://txb.test";
const RELAYER = "https://relayer.test";
const BATCHED = "https://batched.test";
const DATA = "https://data.test";
const CORE = "https://core.test";
const TWAP = "https://twap.test";
const RPC = "https://rpc.test";

// anvil account 0 (shared with the Python suite)
const TEST_KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const TRADER: Address = "0x1111111111111111111111111111111111111111";

const META = {
  chainId: 31337,
  addresses: {
    tradingRouter: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    tradingStorage: "0x2222222222222222222222222222222222222222",
    usdc: "0x3333333333333333333333333333333333333333",
    referral: "0x4444444444444444444444444444444444444444",
  },
  eip712: {
    trading: {
      name: "AvantisTrading",
      version: "1",
      chainId: 31337,
      verifyingContract: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    },
    signatureFormat: "rsv-65-bytes",
  },
  enums: { openOrderType: { market: 0, stop_limit: 1, limit: 2, market_pnl: 3 } },
  units: { price: "1e10", leverage: "1e10", usdc: "1e6" },
  defaults: { executionFeeWei: "0", intentDeadlineMs: 120000, slippagePercent: "1" },
};

/**
 * BTC_UPSIDE: Upside band 2x to 250x, max gain 500%, max SL 80%, profit
 * share 10/20/30% from 0/100/300% gross. Upside TP cap = 500 * 0.7 = 350%.
 */
const UPSIDE_PAIR = {
  index: 116,
  from: "BTC_UPSIDE",
  to: "USD",
  feed: { feedId: "0xbtc" },
  isPairListed: true,
  leverages: { minLeverage: 1.1, maxLeverage: 100, pnlMinLeverage: 2, pnlMaxLeverage: 250 },
  values: { maxGainP: 500, maxSlP: 80 },
  pnlFees: { numTiers: 3, tierP: [0, 100, 300], feesP: [10, 20, 30] },
  storagePairParams: { isPnlTypeAllowed: 1 },
};

const TRADING_SNAPSHOT = {
  pairInfos: {
    "ETH/USD": {
      index: 1,
      from: "ETH",
      to: "USD",
      feed: { feedId: "0xeth" },
      leverages: { minLeverage: 1.1, maxLeverage: 100 },
      storagePairParams: { isPnlTypeAllowed: 0 },
    },
    "BTC_UPSIDE/USD": UPSIDE_PAIR,
  },
};

const CALLDATA = {
  to: META.addresses.tradingRouter,
  from: TRADER,
  data: "0xdeadbeef",
  value: "0x0",
  chainId: 31337,
  description: "Open limit long BTC_UPSIDE/USD",
};

interface Recorded {
  method: string;
  url: URL;
  body: any;
}
type Responder = (req: Recorded) => Response;
interface Route {
  method: string;
  matches: (url: URL) => boolean;
  respond: Responder;
  calls: Recorded[];
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
const ok = (data: unknown) => json({ ok: true, data });

/** Minimal fetch router (same shape as tests/builderCodes.test.ts); records every call. */
class FakeServer {
  private readonly routes: Route[] = [];
  readonly all: Recorded[] = [];

  on(method: string, url: string, respond: Responder): Route {
    const strip = (value: string) => value.replace(/\/$/, "");
    const matches = (u: URL) => strip(`${u.origin}${u.pathname}`) === strip(url);
    const route: Route = { method, matches, respond, calls: [] };
    this.routes.push(route);
    return route;
  }

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
    const req: Recorded = { method, url, body };
    this.all.push(req);
    const route = this.routes.find((r) => r.method === method && r.matches(url));
    if (!route) return json({ error: `unmatched ${method} ${href}` }, 599);
    route.calls.push(req);
    return route.respond(req);
  };
}

/** /v2/meta, the pair snapshot, a 0x0-answering JSON-RPC, and a settling blitz relay. */
function mountCommon(server: FakeServer) {
  server.on("GET", `${TXB}/v2/meta`, () => ok(META));
  server.on("GET", `${DATA}/v2/trading`, () => json(TRADING_SNAPSHOT));
  server.on("POST", RPC, (req) => json({ jsonrpc: "2.0", id: req.body.id, result: "0x0" }));
  const relayCreate = server.on("POST", `${RELAYER}/relays`, () => json({ requestId: "req-9" }));
  server.on("GET", `${RELAYER}/relays/req-9`, () =>
    json({
      requestId: "req-9",
      status: "Finalised",
      receipt: { transactionHash: "0xcc", status: "0x1" },
    }),
  );
  return { relayCreate };
}

/** Delegate-key client (signer != trader) on isolated service URLs. */
function client(overrides: VerantaOptions = {}): Veranta {
  return new Veranta({
    network: "testnet",
    privateKey: TEST_KEY,
    trader: TRADER,
    txBuilderUrl: TXB,
    relayerUrl: RELAYER,
    batchedMarketUrl: BATCHED,
    dataApiUrl: DATA,
    coreApiUrl: CORE,
    twapApiUrl: TWAP,
    rpcUrl: RPC,
    relayPollIntervalMs: 1,
    ...overrides,
  });
}

/** Valid Upside limit: 20x long at 60000 (SL 58000 = 66.7%, TP 66000 = 160% net). */
const LIMIT = { collateral: 100, leverage: 20, price: 60000 };

const ENV_KEYS = [
  "VERANTA_PRIVATE_KEY",
  "VERANTA_TRADER_ADDRESS",
  "VERANTA_EXECUTION",
  "VERANTA_RPC_URL",
  "VERANTA_NETWORK",
  "VERANTA_BUILDER_CODE",
  "VERANTA_BUILDER_FEE_PERCENT",
];
const savedEnv: Record<string, string | undefined> = {};
let server: FakeServer;

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  server = new FakeServer();
  vi.stubGlobal("fetch", server.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe("limitOpen on Upside pairs", () => {
  it("sends the limit type and the Upside pair index, no skipValidation, via passthrough", async () => {
    const { relayCreate } = mountCommon(server);
    const openRoute = server.on("POST", `${TXB}/v2/trade/open`, () => ok(CALLDATA));

    const receipt = await client().trade.limitOpen("BTC_UPSIDE", "long", {
      ...LIMIT,
      stopLoss: 58000,
      takeProfit: 66000,
    });

    expect(receipt.route).toBe("relayer-passthrough");
    expect(relayCreate.calls).toHaveLength(1);
    const body = openRoute.calls[0]!.body;
    expect(body.orderType).toBe("limit");
    expect(body.pairIndex).toBe("116");
    expect(body).not.toHaveProperty("skipValidation");
    expect(body.leverage).toBe("20");
    expect(body.openPrice).toBe("60000");
    expect(body.stopLoss).toBe("58000");
    expect(body.takeProfit).toBe("66000");
  });

  it("sends stop_limit with stop: true", async () => {
    mountCommon(server);
    const openRoute = server.on("POST", `${TXB}/v2/trade/open`, () => ok(CALLDATA));

    await client().trade.limitOpen(116, "short", { ...LIMIT, stop: true });

    const body = openRoute.calls[0]!.body;
    expect(body.orderType).toBe("stop_limit");
    expect(body.pairIndex).toBe("116");
    expect(body).not.toHaveProperty("skipValidation");
  });

  it("leaves a regular pair's limit body unchanged (no skipValidation)", async () => {
    mountCommon(server);
    const openRoute = server.on("POST", `${TXB}/v2/trade/open`, () => ok(CALLDATA));

    await client().trade.limitOpen("ETH/USD", "long", { collateral: 100, leverage: 500, price: 1 });

    const body = openRoute.calls[0]!.body;
    expect(body.orderType).toBe("limit");
    expect(body.pairIndex).toBe("1");
    expect(body).not.toHaveProperty("skipValidation");
    expect(body.leverage).toBe("500");
  });

  it("passes the caller's own skipValidation: true through", async () => {
    mountCommon(server);
    const openRoute = server.on("POST", `${TXB}/v2/trade/open`, () => ok(CALLDATA));

    await client().trade.limitOpen("BTC_UPSIDE", "long", { ...LIMIT, skipValidation: true });

    expect(openRoute.calls[0]!.body.skipValidation).toBe(true);
  });
});

describe("limit order management on Upside pairs", () => {
  it("updates and cancels with the Upside pair index, no special handling", async () => {
    const { relayCreate } = mountCommon(server);
    const updateRoute = server.on("POST", `${TXB}/v2/limit/update`, () => ok(CALLDATA));
    const cancelRoute = server.on("POST", `${TXB}/v2/limit/cancel`, () => ok(CALLDATA));
    const c = client();

    await c.trade.updateLimitOrder("BTC_UPSIDE", 3, { price: 61000, stopLoss: 58500 });
    await c.trade.cancelLimitOrder(116, 3);

    const update = updateRoute.calls[0]!.body;
    expect(update.pairIndex).toBe("116");
    expect(update.orderIndex).toBe("3");
    expect(update.price).toBe("61000");
    expect(update).not.toHaveProperty("skipValidation");
    const cancel = cancelRoute.calls[0]!.body;
    expect(cancel.pairIndex).toBe("116");
    expect(cancel.orderIndex).toBe("3");
    expect(relayCreate.calls).toHaveLength(2);
  });

  it("positions() tags limit orders with isUpside from the pair catalog", async () => {
    mountCommon(server);
    server.on("GET", `${CORE}/user-data`, () =>
      json({
        positions: [],
        limitOrders: [
          { trader: TRADER, pairIndex: 116, index: 0, buy: true, price: "60000" },
          { trader: TRADER, pairIndex: 1, index: 0, buy: true, price: "3000" },
        ],
      }),
    );

    const data = await client().account.positions();

    expect(data.limitOrders.map((o) => o.isUpside)).toEqual([true, false]);
  });
});

describe("TWAP stays unavailable on Upside pairs", () => {
  it("refuses twapOpen / twapClose with UPSIDE_MARKET_ONLY", async () => {
    mountCommon(server);
    const c = client();
    const open = await c.trade
      .twapOpen("BTC_UPSIDE", "long", {
        collateral: 100,
        runTimeSeconds: 600,
        leverage: 10,
        maxLeverage: 20,
      })
      .catch((e: unknown) => e);
    expect(open).toBeInstanceOf(ValidationError);
    expect((open as ValidationError).code).toBe("UPSIDE_MARKET_ONLY");
    expect((open as ValidationError).message).toContain("market and limit orders, no TWAP");

    const close = await c.trade
      .twapClose("BTC_UPSIDE", 0, { coinExposureToClose: 1, runTimeSeconds: 600 })
      .catch((e: unknown) => e);
    expect((close as ValidationError).code).toBe("UPSIDE_MARKET_ONLY");
    expect(server.all.filter((r) => r.url.origin === TWAP)).toEqual([]);
  });
});
