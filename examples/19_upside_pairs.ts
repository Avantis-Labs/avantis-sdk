/**
 * Upside markets (formerly ZFP/zero-fee): separate pairs suffixed _UPSIDE.
 *
 * No flag to pass, trade "BTC_UPSIDE" and the SDK sends the PnL order
 * type automatically. Upside pairs take market and limit / stop-limit
 * orders (no TWAP) and pay a tiered profit share instead of fixed fees.
 */

import { Veranta, compute, limitOrderPrice, pairSymbol } from "veranta-sdk";

const client = new Veranta();

const upside = await client.markets.upsidePairs();
console.log("upside pairs:", [...upside.values()].map(pairSymbol).join(", "));

// The Upside twin of a fixed-fee market:
const twin = await client.markets.upsidePairFor("BTC/USD");
console.log("BTC/USD upside twin:", pairSymbol(twin), "index:", twin.index);

// Profit-share tiers + fee-adjusted max TP:
const tiers = twin.pnlFees ?? {};
console.log("tiers:", tiers.tierP, "fees:", tiers.feesP);
console.log(
  "max TP % net of profit share:",
  compute.adjustedMaxGainP(twin.values?.maxGainP ?? 2500, tiers.tierP ?? [], tiers.feesP ?? []),
);

// Open one (routes as PnL automatically; SL floor applies):
const receipt = await client.trade.marketOpen(twin.index, "long", {
  collateral: 100,
  leverage: 50,
  stopLoss: 0, // set a real SL in production; see compute.pnlOrderMinSl
});
console.log("tx:", receipt.txHash);

// Limit on the Upside pair: same call as any limit, fills as an Upside
// position. Leverage must sit in the Upside band (leverages.pnlMinLeverage
// to pnlMaxLeverage); an SL is optional but must clear the Upside floor
// (the tx-builder validates the order).
const price = await client.markets.price(twin.index);
const limitPrice = price * 0.95;
const leverage = 20;
const slPercent = Math.max(compute.MIN_UPSIDE_SL_P, compute.pnlOrderMinSl(leverage)) + 5;
await client.trade.limitOpen(twin.index, "long", {
  collateral: 50,
  leverage,
  price: limitPrice,
  stopLoss: compute.slPercentToPrice(limitPrice, slPercent, leverage, true),
});

// List it (orders carry no Upside flag on the wire; positions() tags them):
const { limitOrders } = await client.account.positions();
const order = limitOrders.filter((o) => o.pairIndex === twin.index).at(-1);
if (!order) throw new Error("no Upside limit order found");
console.log("upside limit at:", limitOrderPrice(order), "isUpside:", order.isUpside);

// Update / cancel exactly like a regular limit, with the order's own pair index.
await client.trade.cancelLimitOrder(order.pairIndex, order.index);
console.log("canceled");
