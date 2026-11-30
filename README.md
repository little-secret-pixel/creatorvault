# CreatorVault

A creator and media browser powered by the Coomer API with dark/light themes, media-type filters, local bookmarks, creator profile banners, and a keyboard-navigable lightbox.

## Deploy on Netlify (Recommended)

Netlify serves the static site and the `/api/v1/*` proxy function (`netlify/functions/coomer.mjs`) together with zero extra setup:

1. Sign in to [Netlify](https://app.netlify.com/) and select **Add new project → Import an existing project**.
2. Connect this repository and keep the repository root as the base directory (`netlify.toml` configures publishing and functions automatically).
3. Deploy the site and open your generated Netlify URL.

## Deploy on GitHub Pages

All frontend asset paths are relative (`./styles.css`, `./app.js`), so the site works on GitHub Pages project subpaths (`https://<user>.github.io/<repo>/`).

Because GitHub Pages only hosts static files and Coomer may block direct browser CORS requests, you can connect your GitHub Pages site to a deployed Netlify (or Vercel) proxy in any of three ways:

1. **In-app prompt:** When opened on GitHub Pages, click **API proxy** (or use the connection banner) and paste your Netlify site URL (e.g. `https://your-site.netlify.app`). It is saved locally in your browser.
2. **URL parameter:** Open `https://<user>.github.io/<repo>/?api=https://your-site.netlify.app`.
3. **HTML meta tag:** Set `<meta name="creatorvault-api" content="https://your-site.netlify.app/api/v1">` in `index.html`.

The proxy forwards strictly read-only `GET` requests to `https://coomer.st/api/v1/*` and never forwards cookies or credentials.

## Local development

```bash
npm install
npm run dev
```

Then open `http://localhost:3000`.
