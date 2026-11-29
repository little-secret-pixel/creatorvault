# CreatorVault

A creator and media browser powered by the Coomer API.

## Deploy on Netlify

The Coomer API may reject direct browser requests because of CORS. This repository includes a Netlify Function at `netlify/functions/coomer.mjs`, mounted on `/api/v1/*`. The website uses that same-origin path as its API base.

1. Sign in to [Netlify](https://app.netlify.com/).
2. Choose **Add new project → Import an existing project**.
3. Connect GitHub and select `little-secret-pixel/creatorvault`.
4. Keep the repository root as the base directory. The included `netlify.toml` configures the publish and functions directories.
5. Deploy the site and open the generated Netlify URL.

The function forwards GET requests only to the fixed `https://coomer.st` API host. It does not accept a caller-supplied upstream URL or forward account cookies or credentials.

## Local development

Install the Netlify CLI, then run `netlify dev` from the repository root to test the static site and function together.
