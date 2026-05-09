// CoinCap v3 client.
// Docs: https://docs.coincap.io/
// Requires COINCAP_API_KEY (free tier at https://pro.coincap.io/).

const BASE = "https://rest.coincap.io/v3";

function headers(apiKey) {
  return { accept: "application/json", authorization: `Bearer ${apiKey}` };
}

async function callJson(url, apiKey) {
  if (!apiKey) {
    const e = new Error("COINCAP_API_KEY not configured. Free tier at https://pro.coincap.io/.");
    e.status = 503;
    throw e;
  }
  const res = await fetch(url, { headers: headers(apiKey) });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const e = new Error(`CoinCap upstream ${res.status}: ${text.slice(0, 240)}`);
    e.status = res.status === 401 || res.status === 403 ? 503 : 502;
    throw e;
  }
  return res.json();
}

export async function fetchCoinCapAssets({ apiKey, search, limit, offset }) {
  const params = new URLSearchParams();
  if (search) params.set("search", String(search));
  params.set("limit", String(Math.max(1, Math.min(2000, Number(limit) || 100))));
  params.set("offset", String(Math.max(0, Number(offset) || 0)));
  const url = `${BASE}/assets?${params}`;
  const data = await callJson(url, apiKey);
  return { source: "coincap.io", endpoint: "assets", data };
}

export async function fetchCoinCapAsset({ apiKey, id }) {
  if (!id) { const e = new Error("`id` is required"); e.status = 400; throw e; }
  const url = `${BASE}/assets/${encodeURIComponent(id)}`;
  const data = await callJson(url, apiKey);
  return { source: "coincap.io", endpoint: "assets/:id", id, data };
}

export async function fetchCoinCapHistory({ apiKey, id, interval, fromDays }) {
  if (!id) { const e = new Error("`id` is required"); e.status = 400; throw e; }
  const days = Math.max(1, Math.min(365, Number(fromDays) || 7));
  const end = Date.now();
  const start = end - days * 86400 * 1000;
  const params = new URLSearchParams({ interval: String(interval || "h1"), start: String(start), end: String(end) });
  const url = `${BASE}/assets/${encodeURIComponent(id)}/history?${params}`;
  const data = await callJson(url, apiKey);
  return { source: "coincap.io", endpoint: "assets/:id/history", id, interval, fromDays: days, data };
}

export async function fetchCoinCapExchanges({ apiKey, limit }) {
  const params = new URLSearchParams({ limit: String(Math.max(1, Math.min(500, Number(limit) || 50))) });
  const url = `${BASE}/exchanges?${params}`;
  const data = await callJson(url, apiKey);
  return { source: "coincap.io", endpoint: "exchanges", data };
}
