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
  const body =
    result.status === 204
      ? null
      : new Uint8Array(result.body.buffer, result.body.byteOffset, result.body.byteLength);

  return new Response(body, {
    status: result.status,
    headers,
  });
};
