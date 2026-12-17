# Falcon Enterprise on Cloudflare (free plan)

The same phone app as `/falcon/` on the Node server, run as a Cloudflare Worker
with a D1 database. Cloudflare's free plan needs no bank card.

- Shell files (login, icon, service worker, `window.claude` stand-in) come from `../falcon-shell`.
- The app's pages and all data are uploaded by the owner at `/falcon/setup.html`
  in small pieces and kept in D1. They never go into git.
- "Ask Claude" is off (it is not free); safe sheets use the free built-in reader.

## Deploy

Needs an API token with Account permissions Workers Scripts: Edit, D1: Edit,
Account Settings: Read.

```sh
export CLOUDFLARE_API_TOKEN=...   # never commit it
npx wrangler d1 create falcon      # once; copy the id into a local wrangler.deploy.toml
npx wrangler d1 execute falcon --remote --file schema.sql -c wrangler.deploy.toml
npx wrangler secret put APP_PASSWORD -c wrangler.deploy.toml
npx wrangler secret put SESSION_SECRET -c wrangler.deploy.toml
npx wrangler deploy -c wrangler.deploy.toml
```

Then open `https://falcon-enterprise.<your-subdomain>.workers.dev/falcon/`,
log in, upload the Falcon bundle, and on the iPhone use Share, Add to Home Screen.

## Local test

```sh
printf 'APP_PASSWORD=testpass\nSESSION_SECRET=dev\n' > .dev.vars
npx wrangler d1 execute falcon --local --file schema.sql
npx wrangler dev
```
