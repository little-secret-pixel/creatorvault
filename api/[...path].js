export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const incoming = new URL(req.url, "https://creatorvault.local");
    if (!incoming.pathname.startsWith("/api/v1/")) {
      return res.status(404).json({ error: "Unknown API route" });
    }

    // Fixed upstream host: never accept a destination URL from the caller.
    const upstreamUrl = new URL(
      incoming.pathname.replace(/^\/api/, "") + incoming.search,
      "https://coomer.st"
    );

    const upstream = await fetch(upstreamUrl, {
      method: "GET",
      headers: { Accept: "application/json, text/plain, */*" },
      signal: AbortSignal.timeout(20000)
    });

    const body = await upstream.arrayBuffer();
    res.status(upstream.status);
    res.setHeader(
      "Content-Type",
      upstream.headers.get("content-type") || "application/octet-stream"
    );
    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
    return res.send(Buffer.from(body));
  } catch (error) {
    return res.status(502).json({
      error: "Coomer API request failed",
      detail: error.name === "TimeoutError" ? "Upstream request timed out" : error.message
    });
  }
}
