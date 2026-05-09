// Minimal MCP Streamable HTTP transport (JSON-RPC 2.0 over POST /mcp).

const PROTOCOL_VERSION = "2025-06-18";
const NETWORK = "base";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const TOOLS = [
  {
    name: "assets_list",
    description: "Top crypto assets by market cap with current price, supply, market cap, 24h change. $0.005.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        search: { type: "string" },
        limit: { type: "number" },
        offset: { type: "number" },
      },
    },
    _route: "/v1/assets",
    _price: "$0.005",
  },
  {
    name: "asset_get",
    description: "Single-asset spot snapshot (price, supply, market cap, volume) by id/symbol. $0.005.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string" },
      },
    },
    _route: "/v1/asset",
    _price: "$0.005",
  },
  {
    name: "asset_history",
    description: "Historical price series for an asset over a window (interval=m1..d1). $0.02.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string" },
        interval: { type: "string" },
        fromDays: { type: "number" },
      },
    },
    _route: "/v1/asset_history",
    _price: "$0.02",
  },
  {
    name: "exchanges_list",
    description: "Crypto exchanges with volume, trading pairs, percent total volume. $0.005.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "number" },
      },
    },
    _route: "/v1/exchanges",
    _price: "$0.005",
  },
];

function jsonrpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}
function jsonrpcError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: "2.0", id, error: err };
}

function originFromRequest(c) {
  const url = new URL(c.req.url);
  return `${url.protocol}//${url.host}`;
}

function priceToAtomicUsdc(priceStr) {
  const dollars = Number(String(priceStr).replace(/[^0-9.]/g, ""));
  return String(Math.round(dollars * 1_000_000));
}

function syntheticX402Envelope({ tool, originUrl, payTo }) {
  const resource = `${originUrl}${tool._route}`;
  return {
    x402Version: 1,
    error: "X-PAYMENT header is required",
    accepts: [
      {
        scheme: "exact",
        network: NETWORK,
        maxAmountRequired: priceToAtomicUsdc(tool._price),
        resource,
        description: tool.description,
        mimeType: "application/json",
        payTo: payTo || "0x1664530DC2A1CA350B1dbaD1Fc1F1a70c90fe4de",
        maxTimeoutSeconds: 60,
        asset: BASE_USDC,
        extra: { name: "USD Coin", version: "2" },
      },
    ],
  };
}

async function handleSingle(c, msg) {
  const { id, method, params } = msg || {};

  if (method === "initialize") {
    return jsonrpcResult(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: {
        name: "coincap-mcp",
        version: "0.1.0",
        title: "CoinCap Crypto Market Data MCP (x402)",
      },
      instructions: "Pay-per-call MCP. Tools require x402 USDC payment on Base. tools/call returns a 402 envelope; settle X-PAYMENT and retry against the REST endpoint.",
    });
  }

  if (method === "notifications/initialized" || method === "initialized") {
    return null;
  }

  if (method === "tools/list") {
    const tools = TOOLS.map(({ name, description, inputSchema, _price }) => ({
      name,
      description,
      inputSchema,
      annotations: { x402_price: _price, x402_network: "base" },
    }));
    return jsonrpcResult(id, { tools });
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const tool = TOOLS.find((t) => t.name === toolName);
    if (!tool) return jsonrpcError(id, -32602, `Unknown tool: ${toolName}`);
    const origin = originFromRequest(c);
    const payTo = (typeof process !== "undefined" && process.env?.PAY_TO_ADDRESS) || undefined;
    const envelope = syntheticX402Envelope({ tool, originUrl: origin, payTo });
    return jsonrpcResult(id, {
      isError: true,
      content: [
        { type: "text", text: `Payment required: ${tool._price} USDC on Base via x402. Settle the x402 envelope below by signing X-PAYMENT, then POST your arguments to ${origin}${tool._route}.` },
        { type: "text", text: JSON.stringify(envelope, null, 2) },
      ],
      structuredContent: {
        x402: envelope,
        retry_endpoint: `${origin}${tool._route}`,
        price: tool._price,
        network: NETWORK,
      },
    });
  }

  if (method === "ping") return jsonrpcResult(id, {});
  return jsonrpcError(id, -32601, `Method not found: ${method}`);
}

export async function mcpHandler(c) {
  let body;
  try { body = await c.req.json(); } catch {
    return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  if (Array.isArray(body)) {
    const results = [];
    for (const msg of body) { const r = await handleSingle(c, msg); if (r) results.push(r); }
    return c.json(results);
  }
  const r = await handleSingle(c, body);
  if (r === null) return c.body(null, 204);
  return c.json(r);
}

export function mcpInfoHandler(c) {
  return c.json({
    transport: "streamable-http",
    protocolVersion: PROTOCOL_VERSION,
    serverInfo: { name: "coincap-mcp", version: "0.1.0" },
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description, price: t._price })),
    note: "POST JSON-RPC 2.0 to this URL (initialize, tools/list, tools/call).",
  });
}
