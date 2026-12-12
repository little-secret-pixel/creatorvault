import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { proxyCoomerRequest } from "./lib/coomer-proxy.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

app.disable("x-powered-by");

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});

app.get("/api/health", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ ok: true });
});

app.use("/api/v1", async (req, res) => {
  const parsed = new URL(req.originalUrl, "http://localhost");
  const result = await proxyCoomerRequest({
    method: req.method,
    pathname: parsed.pathname,
    search: parsed.search,
    acceptEncoding: req.headers["accept-encoding"] || "",
  });

  res.status(result.status);
  for (const [key, value] of Object.entries(result.headers)) {
    res.setHeader(key, value);
  }
  return res.send(result.body);
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Unknown API route" });
});

// Explicitly serve only public frontend assets (never expose server source files or configs).
const PUBLIC_FILES = new Map([
  ["/", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/index.html", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/app.js", { file: "app.js", type: "application/javascript; charset=utf-8" }],
  ["/styles.css", { file: "styles.css", type: "text/css; charset=utf-8" }],
]);

app.get(["/", "/index.html", "/app.js", "/styles.css"], (req, res) => {
  const entry = PUBLIC_FILES.get(req.path);
  if (!entry) {
    return res.status(404).send("Not found");
  }
  const filePath = path.resolve(__dirname, entry.file);
  if (!filePath.startsWith(__dirname + path.sep)) {
    return res.status(403).send("Forbidden");
  }
  res.setHeader("Content-Type", entry.type);
  res.setHeader("Cache-Control", "no-cache");
  return res.sendFile(filePath);
});

app.use((_req, res) => {
  res.status(404).send("Not found");
});

app.listen(PORT, HOST, () => {
  console.log(`CreatorVault server listening on http://${HOST}:${PORT}`);
});
