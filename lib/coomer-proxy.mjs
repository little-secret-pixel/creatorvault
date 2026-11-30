import { gzipSync } from "node:zlib";

export const COOMER_ORIGIN = "https://coomer.st";
const UPSTREAM_TIMEOUT_MS = 18_000;
const CREATORS_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CREATORS_LIMIT = 200;
const DEFAULT_CREATORS_LIMIT = 60;

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Public, unauthenticated, read-only CORS headers so static hosts (e.g. GitHub Pages)
// can call a deployed Netlify, Vercel, or Cloud Run CreatorVault proxy.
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

async function fetchCoomerUpstream(upstreamUrl, attempt = 0) {
  try {
    // Coomer's DDoS-Guard WAF rejects JSON Accept headers with 403 and explicitly requires Accept: text/css.
    const response = await fetch(upstreamUrl, {
      method: "GET",
      headers: {
        Accept: "text/css",
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent": BROWSER_USER_AGENT,
        Referer: `${COOMER_ORIGIN}/`,
      },
      redirect: "follow",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (response.status >= 500 && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      return fetchCoomerUpstream(upstreamUrl, 1);
    }

    return response;
  } catch (error) {
    if (attempt === 0 && error?.name !== "TimeoutError") {
      await new Promise((resolve) => setTimeout(resolve, 350));
      return fetchCoomerUpstream(upstreamUrl, 1);
    }
    throw error;
  }
}

function fastNameCompare(a, b) {
  const na = String(a?.name || a?.id || "").toLowerCase();
  const nb = String(b?.name || b?.id || "").toLowerCase();
  if (na < nb) return -1;
  if (na > nb) return 1;
  return 0;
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
      const text = await upstream.text();

      if (!upstream.ok) {
        const isHtml = /^\s*</.test(text);
        const message = isHtml
          ? `Coomer returned HTTP ${upstream.status} (blocked by upstream DDoS protection on this server IP).`
          : text.slice(0, 200) || `Upstream returned ${upstream.status}`;
        const error = new Error(message);
        error.status = upstream.status === 403 ? 502 : upstream.status;
        throw error;
      }

      if (/^\s*</.test(text)) {
        const error = new Error(
          "Coomer returned an HTML DDoS challenge instead of JSON for this server IP.",
        );
        error.status = 502;
        throw error;
      }

      let rawList;
      try {
        rawList = JSON.parse(text);
      } catch {
        const error = new Error("Coomer returned malformed JSON for /creators.");
        error.status = 502;
        throw error;
      }

      if (!Array.isArray(rawList)) {
        const error = new Error("Unexpected /creators payload format from upstream.");
        error.status = 502;
        throw error;
      }

      // Sort in-place by popularity (fast numeric comparison; avoids cloning 220k objects or slow ICU localeCompare).
      rawList.sort((a, b) => (Number(b?.favorited) || 0) - (Number(a?.favorited) || 0));

      const servicesSet = new Set();
      for (let i = 0; i < rawList.length; i += 1) {
        const svc = rawList[i]?.service;
        if (svc) servicesSet.add(String(svc));
      }

      creatorsCache = {
        items: rawList,
        services: [...servicesSet].sort(),
        totalCreators: rawList.length,
      };
      creatorsCacheExpiresAt = Date.now() + CREATORS_CACHE_TTL_MS;
      return creatorsCache;
    } catch (error) {
      // Serve stale cache if available when an upstream refresh fails transiently.
      if (creatorsCache) {
        return creatorsCache;
      }
      throw error;
    } finally {
      creatorsFetchInFlight = null;
    }
  })();

  return creatorsFetchInFlight;
}

function formatPublicCreator(creator) {
  return {
    id: String(creator?.id ?? ""),
    name: String(creator?.name ?? creator?.id ?? ""),
    service: String(creator?.service ?? "unknown"),
    indexed: creator?.indexed ?? null,
    updated: creator?.updated ?? null,
    favorited: Number(creator?.favorited) || 0,
  };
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

  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  let matches;

  if (!service && !terms.length) {
    matches = cache.items;
  } else {
    matches = [];
    const list = cache.items;
    for (let i = 0; i < list.length; i += 1) {
      const creator = list[i];
      const creatorSvc = String(creator?.service || "").toLowerCase();
      if (service && creatorSvc !== service) continue;

      if (terms.length) {
        const hay = `${creator?.name ?? ""} ${creator?.id ?? ""} ${creatorSvc}`.toLowerCase();
        let allMatch = true;
        for (let t = 0; t < terms.length; t += 1) {
          if (!hay.includes(terms[t])) {
            allMatch = false;
            break;
          }
        }
        if (!allMatch) continue;
      }

      matches.push(creator);
    }
  }

  let ordered = matches;
  if (sort === "updated") {
    ordered = matches.slice().sort((a, b) => (Number(b?.updated) || 0) - (Number(a?.updated) || 0));
  } else if (sort === "name") {
    ordered = matches.slice().sort(fastNameCompare);
  }

  const slice = ordered.slice(offset, offset + limit).map(formatPublicCreator);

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

  if (pathname === "/api/v1/health") {
    return {
      status: 200,
      headers: {
        ...PUBLIC_CORS_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
      body: Buffer.from(JSON.stringify({ ok: true, proxy: "coomer" })),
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
