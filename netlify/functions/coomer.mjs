// Netlify Function: proxies CreatorVault API calls to Coomer.
export const config = {
  path: "/api/v1/*",
  method: ["GET"]
};

export default async (request) => {
  try {
    const incoming = new URL(request.url);
    const upstreamUrl = new URL(incoming.pathname + incoming.search, "https://coomer.st");

    const upstream = await fetch(upstreamUrl, {
      method: "GET",
      headers: {
        // Keep the suggested text/css preference while accepting API payloads.
        Accept: "text/css, application/json;q=0.9, text/plain;q=0.8, */*;q=0.7"
      },
      signal: AbortSignal.timeout(20000)
    });

    const headers = new Headers();
    headers.set("content-type", upstream.headers.get("content-type") || "application/octet-stream");
    headers.set("cache-control", "public, max-age=60, s-maxage=60, stale-while-revalidate=300");

    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    return Response.json({
      error: "Coomer API request failed",
      detail: error.name === "TimeoutError" ? "Upstream request timed out" : error.message
    }, { status: 502 });
  }
};
