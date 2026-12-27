# RITrade

MSRIT student marketplace project for the IDT lab.

## Projects

- `web/` — React/Vite marketplace with Supabase email sign-up, listings, and photo storage. See [`web/README.md`](web/README.md).
- `market/` — standalone local demo using Node.js and SQLite.
- `supabase/marketplace.sql` — Postgres tables, storage bucket, and row-level security setup for the shared marketplace.

The shared `web/` app uses the Supabase Auth project as its identity source. The `market/` folder remains a separate local prototype and does not share its users or listings.

## Run the local demo

Requires Node.js 22.13 or newer. From this repository:

```sh
cd market
node server.js
```

Open http://localhost:3000. This local demo uses `market/market.db` and stores photos in `market/uploads/`.
