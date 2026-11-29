// Netlify Function: proxies CreatorVault API calls to Coomer.
// The function is mounted at /api/v1/* so the frontend can use a same-origin URL.
export const config = {
  path: "/api/v1/*",
  method: ["GET"]
};

export default async (request) => {
  try {
    const incoming = new URL(request.url);
    // Keep the requested API path and query string, but pin the upstream host.
    const upstreamUrl = new URL(
      incoming.pathname + incoming.search,
      "https://coomer.st"
    );

    const upstream = await fetch(upstreamUrl, {
      method: "GET",
      headers: {
        Accept: "application/json, text/plain, */*"
      },
      signal: AbortSignal.timeout(20000)
    });

    const headers = new Headers();
    headers.set(
      "content-type",
      upstream.headers.get("content-type") || "application/octet-stream"
    );
    headers.set("cache-control", "public, max-age=60, s-maxage=60, stale-while-revalidate=300");

    return new Response(upstream.body, {
      status: upstream.status,
      headers
    });
  } catch (error) {
    return Response.json({
      error: "Coomer API request failed",
      detail: error.name === "TimeoutError" ? "Upstream request timed out" : error.message
    }, { status: 502 });
  }
};
