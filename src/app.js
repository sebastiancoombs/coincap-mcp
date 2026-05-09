import { Hono } from "hono";
import { paymentMiddleware } from "x402-hono";
import { paidCallsCapture, mountPaidCallsAdmin } from "./paid-calls.js";
import { createFacilitatorConfig } from "@coinbase/x402";
import { fetchCoinCapAsset, fetchCoinCapAssets, fetchCoinCapExchanges, fetchCoinCapHistory } from "./fetcher.js";
import { mcpHandler, mcpInfoHandler } from "./mcp.js";

import agentCard from "./static/.well-known/agent-card.json" with { type: "json" };
import mcpManifest from "./static/.well-known/mcp.json" with { type: "json" };
import aiPlugin from "./static/.well-known/ai-plugin.json" with { type: "json" };
import openapiYaml from "./static/openapi.yaml";
import agentDiscoveryHtml from "./static/agent-discovery.html";

const PAY_TO = process.env.PAY_TO_ADDRESS;
const NETWORK = process.env.X402_NETWORK || "base";
const FACILITATOR_URL = process.env.X402_FACILITATOR_URL;
const CDP_API_KEY_ID = process.env.CDP_API_KEY_ID;
const CDP_API_KEY_SECRET = process.env.CDP_API_KEY_SECRET;
const API_KEY = process.env.COINCAP_API_KEY;

const FACILITATOR =
  CDP_API_KEY_ID && CDP_API_KEY_SECRET
    ? createFacilitatorConfig(CDP_API_KEY_ID, CDP_API_KEY_SECRET)
    : FACILITATOR_URL
    ? { url: FACILITATOR_URL }
    : undefined;

const SERVICE_SLUG = "coincap-mcp";
const PRICE_BY_PATH = {
  "/v1/assets": 5000,
  "/v1/asset": 5000,
  "/v1/asset_history": 20000,
  "/v1/exchanges": 5000,
};

const app = new Hono();

app.get("/healthz", (c) =>
  c.json({
    ok: true,
    service: "coincap-mcp",
    sources: ["CoinCap v3 API"], coincap_api_key_configured: Boolean(API_KEY),
  })
);

// Discovery surfaces — UNPAID. Mounted before the paywall.
app.get("/.well-known/agent-card.json", (c) => c.json(agentCard));
app.get("/.well-known/mcp.json", (c) => c.json(mcpManifest));
app.get("/.well-known/ai-plugin.json", (c) => c.json(aiPlugin));
app.get("/openapi.yaml", (c) =>
  c.text(openapiYaml, 200, { "content-type": "application/yaml" })
);
app.get("/agent-discovery", (c) => c.html(agentDiscoveryHtml));

// MCP transport — unpaid (catalog discovery).
app.get("/mcp", mcpInfoHandler);
app.post("/mcp", mcpHandler);

app.get("/", (c) =>
  c.json({
    service: "coincap-mcp",
    version: "0.1.0",
    description: "Pay-per-call MCP for CoinCap v3 real-time crypto market data (assets, exchanges, rates, history). USDC on Base via x402.",
    source: { name: "CoinCap v3 API", url: "https://docs.coincap.io/", docs: "https://docs.coincap.io/" },
    endpoints: {
      "POST /v1/assets": { price: "$0.005", network: NETWORK, source: "CoinCap v3 API", auth_required: API_KEY ? "configured" : "COINCAP_API_KEY missing — endpoint will return 503" },
      "POST /v1/asset": { price: "$0.005", network: NETWORK, source: "CoinCap v3 API", auth_required: API_KEY ? "configured" : "COINCAP_API_KEY missing — endpoint will return 503" },
      "POST /v1/asset_history": { price: "$0.02", network: NETWORK, source: "CoinCap v3 API", auth_required: API_KEY ? "configured" : "COINCAP_API_KEY missing — endpoint will return 503" },
      "POST /v1/exchanges": { price: "$0.005", network: NETWORK, source: "CoinCap v3 API", auth_required: API_KEY ? "configured" : "COINCAP_API_KEY missing — endpoint will return 503" }
    },
    pay_to: PAY_TO || null,
    repo: "https://github.com/sebastiancoombs/coincap-mcp",
  })
);

if (PAY_TO) {
  app.use(
    paymentMiddleware(
      PAY_TO,
      {
        "POST /v1/assets": {
          price: "$0.005",
          network: NETWORK,
          config: {
            description: "Top crypto assets by market cap with current price, supply, market cap, 24h change. $0.005.",
            discoverable: true,
            inputSchema: {
              bodyType: "json",
              bodyFields: {
              search: { type: "string", description: "Substring filter on asset name/symbol (optional)", example: "bitcoin" },
              limit: { type: "integer", description: "Max rows (1\u20132000)", example: 100 },
              offset: { type: "integer", description: "Pagination offset", example: 0 },
              },
            },
          },
        },
        "POST /v1/asset": {
          price: "$0.005",
          network: NETWORK,
          config: {
            description: "Single-asset spot snapshot (price, supply, market cap, volume) by id/symbol. $0.005.",
            discoverable: true,
            inputSchema: {
              bodyType: "json",
              bodyFields: {
              id: { type: "string", description: "CoinCap asset id (e.g., bitcoin, ethereum)", example: "bitcoin" },
              },
            },
          },
        },
        "POST /v1/asset_history": {
          price: "$0.02",
          network: NETWORK,
          config: {
            description: "Historical price series for an asset over a window (interval=m1..d1). $0.02.",
            discoverable: true,
            inputSchema: {
              bodyType: "json",
              bodyFields: {
              id: { type: "string", description: "CoinCap asset id", example: "bitcoin" },
              interval: { type: "string", description: "Bucket size (m1, m5, m15, m30, h1, h2, h6, h12, d1)", example: "h1" },
              fromDays: { type: "integer", description: "Look back this many days", example: 7 },
              },
            },
          },
        },
        "POST /v1/exchanges": {
          price: "$0.005",
          network: NETWORK,
          config: {
            description: "Crypto exchanges with volume, trading pairs, percent total volume. $0.005.",
            discoverable: true,
            inputSchema: {
              bodyType: "json",
              bodyFields: {
              limit: { type: "integer", description: "Max rows (1\u2013500)", example: 50 },
              },
            },
          },
        },
      },
      FACILITATOR
    )
  );
  app.use(paidCallsCapture({ service: SERVICE_SLUG, priceByPath: PRICE_BY_PATH }));
  console.log(
    `[startup] facilitator=${
      CDP_API_KEY_ID && CDP_API_KEY_SECRET
        ? "coinbase-cdp"
        : FACILITATOR_URL || "x402.org-default"
    } coincap_api_key=${API_KEY ? "configured" : "missing"}`
  );
} else {
  console.warn("[startup] PAY_TO_ADDRESS not set — running in UNPAID mode.");
}

app.post("/v1/assets", async (c) => {
  let body;
  try { body = await c.req.json(); } catch { body = {}; }
  const { search, limit, offset } = body || {};
  try {
    const out = await fetchCoinCapAssets({ apiKey: API_KEY, search, limit, offset });
    return c.json(out);
  } catch (err) {
    const status = err.status || 500;
    return c.json({ error: "fetchCoinCapAssets_failed", message: String(err.message || err) }, status);
  }
});

app.post("/v1/asset", async (c) => {
  let body;
  try { body = await c.req.json(); } catch { body = {}; }
  const { id } = body || {};
  try {
    const out = await fetchCoinCapAsset({ apiKey: API_KEY, id });
    return c.json(out);
  } catch (err) {
    const status = err.status || 500;
    return c.json({ error: "fetchCoinCapAsset_failed", message: String(err.message || err) }, status);
  }
});

app.post("/v1/asset_history", async (c) => {
  let body;
  try { body = await c.req.json(); } catch { body = {}; }
  const { id, interval, fromDays } = body || {};
  try {
    const out = await fetchCoinCapHistory({ apiKey: API_KEY, id, interval, fromDays });
    return c.json(out);
  } catch (err) {
    const status = err.status || 500;
    return c.json({ error: "fetchCoinCapHistory_failed", message: String(err.message || err) }, status);
  }
});

app.post("/v1/exchanges", async (c) => {
  let body;
  try { body = await c.req.json(); } catch { body = {}; }
  const { limit } = body || {};
  try {
    const out = await fetchCoinCapExchanges({ apiKey: API_KEY, limit });
    return c.json(out);
  } catch (err) {
    const status = err.status || 500;
    return c.json({ error: "fetchCoinCapExchanges_failed", message: String(err.message || err) }, status);
  }
});

mountPaidCallsAdmin(app);

export { app };
