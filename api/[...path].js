import { proxyCoomerRequest } from "../lib/coomer-proxy.mjs";

export default async function handler(req, res) {
  const incoming = new URL(req.url, "https://creatorvault.local");
  const result = await proxyCoomerRequest({
    method: req.method,
    pathname: incoming.pathname,
    search: incoming.search,
    acceptEncoding: req.headers?.["accept-encoding"] || "",
  });

  res.status(result.status);
  for (const [key, value] of Object.entries(result.headers)) {
    res.setHeader(key, value);
  }
  return res.send(result.body);
}
