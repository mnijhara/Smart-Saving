# smartsaving.cards

Ask what you're buying and get an AI estimate of which credit card in
your wallet may save you the most in India. Offers change often — always
verify the final discount before paying.

## Run locally

**Prerequisites:** Node.js 18+

1. Install dependencies: `npm install`
2. Build the client: `npm run build`
3. Set `GEMINI_API_KEY` in your **server** environment (see
   `.env.example`) and start the server: `npm start`
   The browser calls `POST /api/advisor`; only the server holds the key.
   Never put the key in a client build or a `VITE_*` variable.

For frontend-only development, `npm run dev` serves the UI, but the
advisor needs the Node server above.

## Build / deploy

- `npm run build` — build the client into `dist/`
- `npm run build:server` — bundle `server_src.cjs` into `server.cjs`
  (edit `server_src.cjs`, not the bundle)
- `npm run lint` — typecheck
- `npm start` — run the production server (static site + `/api/advisor`)

See [docs/SECURITY-SETUP.md](docs/SECURITY-SETUP.md) for key rotation and
the Supabase row-level-security lockdown. Cloud sync is disabled until
it is backed by authenticated sign-in.
