import { gzipSync } from "node:zlib";

export const COOMER_ORIGIN = "https://coomer.st";
const UPSTREAM_TIMEOUT_MS = 20_000;
const CREATORS_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CREATORS_LIMIT = 200;
const DEFAULT_CREATORS_LIMIT = 60;

// Public, unauthenticated, read-only CORS headers so static hosts (e.g. GitHub Pages)
// can call a deployed Netlify or Vercel CreatorVault proxy.
const PUBLIC_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Accept, Content-Type",
  "Access-Control-Max-Age": "86400",
};

let creatorsCache = null;
let creatorsCacheExpiresAt = 0;
let creatorsFetchInFlight = null;

/**
 * Validates and builds the upstream Coomer API URL.
 * Enforces strict origin confinement to https://coomer.st and /api/v1/* paths.
 */
export function buildUpstreamUrl(pathname, search = "") {
  if (typeof pathname !== "string") return null;

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  // Reject path traversal, backslashes, control characters, and protocol-relative prefixes (raw or encoded).
  for (const candidate of [pathname, decodedPath]) {
    if (
      candidate.includes("\\") ||
      candidate.includes("..") ||
      candidate.includes("//") ||
      /[\u0000-\u001f\u007f]/.test(candidate)
    ) {
      return null;
    }
  }

  let normalizedPath = pathname;
  // Normalize legacy /api/v1/creators.txt requests to the active /api/v1/creators endpoint.
  if (normalizedPath === "/api/v1/creators.txt") {
    normalizedPath = "/api/v1/creators";
  }

  if (!normalizedPath.startsWith("/api/v1/") || normalizedPath.length <= "/api/v1/".length) {
    return null;
  }

  let upstreamUrl;
  try {
    upstreamUrl = new URL(normalizedPath + (search || ""), COOMER_ORIGIN);
  } catch {
    return null;
  }

  if (upstreamUrl.origin !== COOMER_ORIGIN) return null;
  if (!upstreamUrl.pathname.startsWith("/api/v1/")) return null;

  return upstreamUrl;
}

async function fetchCoomerUpstream(upstreamUrl) {
  // Coomer's DDoS-Guard WAF rejects JSON Accept headers with 403 and explicitly requires Accept: text/css.
  return fetch(upstreamUrl, {
    method: "GET",
    headers: {
      Accept: "text/css",
      "User-Agent": "CreatorVault/1.0",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
}

async function loadCachedCreators() {
  const now = Date.now();
  if (creatorsCache && now < creatorsCacheExpiresAt) {
    return creatorsCache;
  }

  if (creatorsFetchInFlight) {
    return creatorsFetchInFlight;
  }

  creatorsFetchInFlight = (async () => {
    try {
      const upstream = await fetchCoomerUpstream(new URL("/api/v1/creators", COOMER_ORIGIN));
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => "");
        const error = new Error(text.slice(0, 200) || `Upstream returned ${upstream.status}`);
        error.status = upstream.status;
        throw error;
      }

      const data = await upstream.json();
      const rawList = Array.isArray(data) ? data : [];

      const byPopular = [...rawList].sort((a, b) => {
        const favDiff = (Number(b?.favorited) || 0) - (Number(a?.favorited) || 0);
        if (favDiff !== 0) return favDiff;
        return String(a?.name || a?.id || "").localeCompare(String(b?.name || b?.id || ""));
      });

      const servicesSet = new Set();
      for (const creator of byPopular) {
        if (creator?.service) servicesSet.add(String(creator.service));
      }
      const services = [...servicesSet].sort();

      const prepared = byPopular.map((creator) => ({
        id: String(creator?.id ?? ""),
        name: String(creator?.name ?? creator?.id ?? ""),
        service: String(creator?.service ?? "unknown"),
        indexed: creator?.indexed ?? null,
        updated: creator?.updated ?? null,
        favorited: Number(creator?.favorited) || 0,
        _search: `${creator?.name ?? ""} ${creator?.id ?? ""} ${creator?.service ?? ""}`.toLowerCase(),
      }));

      creatorsCache = {
        items: prepared,
        services,
        totalCreators: prepared.length,
      };
      creatorsCacheExpiresAt = Date.now() + CREATORS_CACHE_TTL_MS;
      return creatorsCache;
    } finally {
      creatorsFetchInFlight = null;
    }
  })();

  return creatorsFetchInFlight;
}

function queryCreators(cache, searchParams) {
  const q = (searchParams.get("q") || "").trim().toLowerCase().slice(0, 100);
  const service = (searchParams.get("service") || "").trim().toLowerCase();
  const sort = (searchParams.get("sort") || "popular").trim().toLowerCase();

  const rawOffset = Number.parseInt(searchParams.get("offset") || searchParams.get("o") || "0", 10);
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

  const rawLimit = Number.parseInt(
    searchParams.get("limit") || String(DEFAULT_CREATORS_LIMIT),
    10,
  );
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(rawLimit, 1), MAX_CREATORS_LIMIT)
    : DEFAULT_CREATORS_LIMIT;

  let filtered = cache.items;

  if (service) {
    filtered = filtered.filter((creator) => creator.service.toLowerCase() === service);
  }

  if (q) {
    const terms = q.split(/\s+/).filter(Boolean);
    filtered = filtered.filter((creator) => terms.every((term) => creator._search.includes(term)));
  }

  let ordered = filtered;
  if (sort === "updated") {
    ordered = [...filtered].sort((a, b) => (Number(b.updated) || 0) - (Number(a.updated) || 0));
  } else if (sort === "name") {
    ordered = [...filtered].sort((a, b) => a.name.localeCompare(b.name));
  }

  const slice = ordered
    .slice(offset, offset + limit)
    .map(({ _search, ...publicCreator }) => publicCreator);

  return {
    total: ordered.length,
    totalCreators: cache.totalCreators,
    offset,
    limit,
    hasMore: offset + slice.length < ordered.length,
    services: cache.services,
    items: slice,
  };
}

function resolveContentType(upstreamContentType, bodyBuffer) {
  const ct = (upstreamContentType || "").toLowerCase();
  // Coomer serves JSON with Content-Type: text/css because of the Accept: text/css workaround.
  if (!ct || ct.startsWith("text/css") || ct.startsWith("application/octet-stream")) {
    const sample = bodyBuffer.subarray(0, 32).toString("utf8").trimStart();
    if (sample.startsWith("{") || sample.startsWith("[")) {
      return "application/json; charset=utf-8";
    }
  }
  return upstreamContentType || "application/json; charset=utf-8";
}

function encodePayload(bodyBuffer, contentType, acceptEncoding = "") {
  const headers = {
    ...PUBLIC_CORS_HEADERS,
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
  };

  if (
    typeof acceptEncoding === "string" &&
    /\bgzip\b/i.test(acceptEncoding) &&
    bodyBuffer.length > 1024
  ) {
    headers["Content-Encoding"] = "gzip";
    headers["Vary"] = "Accept-Encoding";
    return { body: gzipSync(bodyBuffer, { level: 6 }), headers };
  }

  return { body: bodyBuffer, headers };
}

/**
 * Shared proxy handler used by Express (local/AI Studio), Vercel, and Netlify runtimes.
 */
export async function proxyCoomerRequest({
  method = "GET",
  pathname = "",
  search = "",
  acceptEncoding = "",
}) {
  if (method === "OPTIONS") {
    return {
      status: 204,
      headers: {
        ...PUBLIC_CORS_HEADERS,
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
      body: Buffer.alloc(0),
    };
  }

  if (method !== "GET") {
    return {
      status: 405,
      headers: {
        ...PUBLIC_CORS_HEADERS,
        Allow: "GET, OPTIONS",
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
      body: Buffer.from(JSON.stringify({ error: "Method not allowed" })),
    };
  }

  const upstreamUrl = buildUpstreamUrl(pathname, search);
  if (!upstreamUrl) {
    return {
      status: 404,
      headers: {
        ...PUBLIC_CORS_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
      body: Buffer.from(JSON.stringify({ error: "Unknown API route" })),
    };
  }

  try {
    // Handle /api/v1/creators with server-side caching + pagination/filtering so responses stay small and fast.
    if (upstreamUrl.pathname === "/api/v1/creators") {
      const params = upstreamUrl.searchParams;
      const wantsPaginated =
        params.get("paginated") === "1" ||
        params.has("q") ||
        params.has("service") ||
        params.has("limit") ||
        params.has("offset") ||
        params.has("o") ||
        params.has("sort");

      if (wantsPaginated) {
        const cache = await loadCachedCreators();
        const payload = queryCreators(cache, params);
        const raw = Buffer.from(JSON.stringify(payload));
        const encoded = encodePayload(raw, "application/json; charset=utf-8", acceptEncoding);
        return {
          status: 200,
          headers: {
            ...encoded.headers,
            "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
          },
          body: encoded.body,
        };
      }
    }

    const upstream = await fetchCoomerUpstream(upstreamUrl);
    const bodyBuffer = Buffer.from(await upstream.arrayBuffer());
    const contentType = resolveContentType(upstream.headers.get("content-type"), bodyBuffer);

    const encoded = encodePayload(bodyBuffer, contentType, acceptEncoding);
    const cacheControl = upstream.ok
      ? "public, max-age=60, s-maxage=60, stale-while-revalidate=300"
      : "no-store";

    return {
      status: upstream.status,
      headers: {
        ...encoded.headers,
        "Cache-Control": cacheControl,
      },
      body: encoded.body,
    };
  } catch (error) {
    const status = error?.status && Number.isInteger(error.status) ? error.status : 502;
    return {
      status,
      headers: {
        ...PUBLIC_CORS_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
      body: Buffer.from(
        JSON.stringify({
          error: "Coomer API request failed",
          detail:
            error?.name === "TimeoutError"
              ? "Upstream request timed out"
              : error?.message || "Unexpected upstream error",
        }),
      ),
    };
  }
}
