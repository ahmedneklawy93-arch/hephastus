# Falcon Enterprise on Cloudflare (free plan)

The same phone app as `/falcon/` on the Node server, run as a Cloudflare Worker
with a D1 database. Cloudflare's free plan needs no bank card.

- Shell files (login, icon, service worker, `window.claude` stand-in) come from `../falcon-shell`.
- The app's pages and all data are uploaded by the owner at `/falcon/setup.html`
  in small pieces and kept in D1. They never go into git.
- "Ask Claude" is off (it is not free); safe sheets use the free built-in reader.

## Deploy

The Worker is one script: `build-shell.mjs` packs `../falcon-shell` into it,
and the D1 tables make themselves on first use. The first visit to
`/falcon/` asks the owner to choose the password (or set `APP_PASSWORD` as a
Cloudflare secret instead).

```sh
npx wrangler deploy        # creates the D1 database "falcon" on the first deploy
```

Or connect this repository in the Cloudflare dashboard (Workers, Import a
repository, root directory `hephastus/falcon-worker`).

Then open `https://falcon-enterprise.<your-subdomain>.workers.dev/falcon/`,
choose the password, upload the Falcon bundle, and on the iPhone use Share,
Add to Home Screen.

## Local test

```sh
npx wrangler dev
```
