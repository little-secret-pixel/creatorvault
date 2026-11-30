import { proxyCoomerRequest } from "../../lib/coomer-proxy.mjs";

// Netlify Function: proxies CreatorVault API calls to Coomer.
export const config = {
  path: "/api/v1/*",
  method: ["GET", "OPTIONS"],
};

export default async (request) => {
  const incoming = new URL(request.url);
  const result = await proxyCoomerRequest({
    method: request.method,
    pathname: incoming.pathname,
    search: incoming.search,
    acceptEncoding: "",
  });

  const headers = new Headers(result.headers);
  return new Response(result.status === 204 ? null : result.body, {
    status: result.status,
    headers,
  });
};
