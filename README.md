# CreatorVault

A creator and media browser powered by the Coomer API.

## Deploy with Vercel

The Coomer API may reject requests made directly from a browser due to CORS. This repository includes a Vercel serverless proxy at `api/[...path].js`. The website now requests data through its own `/api/v1` route.

1. Open Vercel and choose **Add New → Project**.
2. Import `little-secret-pixel/creatorvault` from GitHub.
3. Leave the project root at the repository root and use the default settings.
4. Deploy, then open the Vercel URL.

**Important:** GitHub Pages only hosts static files and cannot run this proxy. Deploy the repository to Vercel (or another host that supports serverless functions) for API requests to work.

The proxy forwards GET requests only to the fixed `https://coomer.st` API host and does not forward account cookies or credentials.
