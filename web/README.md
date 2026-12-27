# RITrade

MSRIT student marketplace frontend. It uses the existing Supabase Auth project for sign-up and sign-in, Supabase Postgres for listings, and a private Supabase Storage bucket for listing photos.

## Set up the shared backend

1. In the Supabase dashboard, open **SQL Editor** and run `supabase/marketplace.sql` from the repository root. It creates the profile, listing, and image-path tables, policies, and the private `listing-images` bucket.
2. Copy `.env.example` to `.env` in this directory and fill in the project URL and publishable key from Supabase.
3. In Supabase Auth URL settings, allow the local Vite URL and your deployed Vercel URL as redirect URLs.

`VITE_REQUIRE_MSRIT_EMAIL=false` keeps local testing open to any valid email address. Setting it to `true` adds the MSRIT email-format check to the signup form. This is a frontend check only; before a campus-only launch, add the same restriction to database access policies and configure email delivery for student addresses.

Only the publishable key belongs in browser configuration. Never put the service-role key in this app or in Vercel's `VITE_` variables.

## Run locally

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. Create an account with an MSRIT email; Supabase sends its verification email. After confirming and logging in, students can browse listings, add listings with up to three photos, and mark or remove their own listings.

## Deploy on Vercel

Import the repository and set the Vercel **Root Directory** to `web`. Use `npm run build` as the build command and `dist` as the output directory. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the Vercel project environment settings, then add the deployed URL to Supabase Auth's allowed redirect URLs.
