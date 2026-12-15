# TruckerReach CRM

TruckerReach CRM is a creator discovery and outreach workspace for trucking-related YouTube channels.

## Project setup

- Use Node.js 22.x for local development and deployment.
- `apps/web` - React, TypeScript, Vite, and Material UI dashboard
- `apps/api` - protected Express API and scraper services
- `apps/api/src/worker.ts` - local background discovery worker
- `supabase/migrations` - database migrations

## Run the dashboard

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

In a second terminal, run the local API with `npm run dev:api`. To process discovery jobs locally, run `npm run dev:worker` in another terminal. The dashboard proxies its protected `/api` requests to `http://127.0.0.1:3001`. If the worker is stopped, the dashboard and API remain available and new or resumed jobs stay queued until the worker returns.

## Backend configuration

`.env.example` contains placeholders only. Copy it to `.env` and replace every placeholder:

- `APP_ACCESS_KEY` - generate a random value of at least 32 characters, for example `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` - backend-only Supabase credentials. Never add the service-role key to a `VITE_` variable or expose it to the browser.
- `SUPABASE_OWNER_ID` - an existing Supabase Auth user's UUID. The CRM does not use Supabase sign-in; the ID is required by the database foreign keys and scopes records.
- `YOUTUBE_API_KEY` - YouTube Data API v3 key; server-side only. The API uses it for manual email rechecks, and the local worker uses it for discovery and automatic email collection.
- `PORT`, `NODE_ENV` - local API settings. Vercel supplies the runtime port; set `NODE_ENV=production` for a production deployment.

The access key is checked by Express. Successful validation creates a 12-hour, HTTP-only, `SameSite=Strict` session cookie; production cookies also use `Secure`. All CRM API routes except login/logout require the signed cookie. Supabase service-role access and YouTube requests run only in the backend.

Email collection checks public channel descriptions and up to 15 recent public video descriptions with the official YouTube Data API. It also checks a limited number of publicly linked website pages, follows the site's `robots.txt` rules, and records the source URL and collection method. CAPTCHA and YouTube's hidden-email verification are never accessed or automated. If you see a protected email on the channel, mark it for manual verification, open the channel, and enter the revealed email yourself.

The collector only saves plainly listed email addresses; it does not reconstruct obfuscated addresses or inspect hidden page content.

## Database migrations

Apply these files in timestamp order in the Supabase SQL Editor:

1. `supabase/migrations/20261214234500_initial_schema.sql`
2. `supabase/migrations/20261215000100_add_pipeline_status.sql`
3. `supabase/migrations/20261215001200_add_youtube_channel_metadata.sql`
4. `supabase/migrations/20261215012000_add_public_email_collection.sql`
5. `supabase/migrations/20261215020000_add_scrape_reliability.sql`
6. `supabase/migrations/20261215030000_add_outreach_management.sql`
7. `supabase/migrations/20261215040000_grant_backend_table_access.sql`

The third migration adds YouTube view/video counts and evidence-based location fields. The fourth adds deduplicated email provenance records and migrates existing email statuses. The fifth adds an RLS-protected scraper activity log and service-role-only atomic functions for worker claims, batch checkpoints, pause/resume, failure recording, and stale-job recovery. The sixth adds creator categories and RLS-protected contact history. The seventh grants the backend service role the CRUD privileges required by the API and worker while keeping RLS enabled. Earlier migrations are not modified.

RLS remains enabled. The API and local worker use the backend-only service-role key; do not connect Supabase directly from React. The owner ID must correspond to an actual Supabase Auth user while these migrations retain their `auth.users` foreign keys.

The local scraper claims each search with a unique worker token, heartbeats every 20 seconds, and recovers workers after 90 seconds without a heartbeat. It saves each successful YouTube page before continuing, resumes from the last checkpoint after restart, and records discovered, duplicate-skipped, failed, and batch-processed activity. New search results are kept only when YouTube explicitly reports the channel country as US; channels without country metadata are excluded to avoid treating unknown locations as US. For each newly discovered channel, it also checks public YouTube descriptions and linked public websites for emails while respecting robots.txt. Run `npm run email:backfill -- --dry-run` to preview existing channels without emails, then `npm run email:backfill` to check them. An interrupted, partially inserted page is safe to replay because channel IDs remain unique and existing creator details are not overwritten. If a worker becomes stale, the job is paused and can be resumed from the dashboard. The Vercel API only queues and controls jobs; it never runs the long discovery loop.

## Outreach management

Creators can be categorized and filtered by category, email availability, email status, and outreach status. The creator details dialog stores contact dates, methods, notes, reply status, and next follow-up dates. The dashboard groups follow-ups into overdue, due today, and upcoming; CSV exports are available for all creators, creators with emails, ready-to-contact creators, or the currently filtered results.

Do not configure an email sender for this phase. Outreach messages are recorded manually; the application does not send emails.

## Tests

- `npm run test:api` runs authentication, discovery, email collection, outreach/contact-history, CSV export, and YouTube client unit tests.
- `npm run supabase:smoke` tests channel/category/contact/email persistence, duplicate prevention, email status updates, and scraper claim/checkpoint/recovery operations using the local server-only Supabase service-role key. It creates temporary records and removes them after the run.

## Vercel deployment

The root `vercel.json` uses Vercel Services (currently Beta) to deploy the Vite dashboard and Express API as two services in one project. Public `/api/*` requests route to the API service; all other paths route to the web service. The React app uses same-origin `/api` requests. No service binding is needed because the browser reaches the API through public routing, and the API talks directly to Supabase and YouTube.

1. Apply all seven Supabase migrations in the order above and confirm the configured owner UUID exists in Supabase Auth.
2. Import the GitHub repository into Vercel as one project with the repository root (`.`) as the project root. Keep the service roots and commands from `vercel.json`: `apps/web` builds with `npm run build` to `dist`; `apps/api` builds with `npm run build` and serves the Express entrypoint at `src/vercel.ts`.
3. Configure these server-side Vercel environment variables for Production (and Preview if preview deployments will be used): `APP_ACCESS_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_OWNER_ID`, `YOUTUBE_API_KEY`, and `NODE_ENV=production`. Do not create any `VITE_` secrets. `PORT` is not required on Vercel.
4. Deploy only after reviewing the configuration and verifying the environment variables. The CRM API and dashboard work without the local worker; scrape jobs remain queued, and new-channel email collection does not run, until the worker starts.
5. On the PC that runs scraping, configure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_OWNER_ID`, and `YOUTUBE_API_KEY` in its untracked `.env`, run `npm run build`, then run `npm run worker`. `APP_ACCESS_KEY` is not needed by the worker.

The email-collection endpoint makes bounded YouTube and public-website requests synchronously and may approach the configured 60-second function limit if remote sites are slow. Verify that the Vercel plan supports this duration; if it proves unreliable, move email collection to an asynchronous worker rather than increasing serverless work indefinitely.

## GitHub publishing

This project directory may need a local Git repository initialized. Before the first push, check that `.env` is ignored and inspect the staged file list for credentials:

```powershell
git init -b main
git check-ignore -v .env
git add .
git status --short
git diff --cached --name-only
git diff --cached
```

Only commit after confirming `.env` is absent and `.env.example` contains placeholders. Create an empty GitHub repository, then set its URL and push:

```powershell
git remote add origin https://github.com/<YOUR-ACCOUNT>/<YOUR-REPOSITORY>.git
git commit -m "Prepare TruckerReach CRM for deployment"
git push -u origin main
```
