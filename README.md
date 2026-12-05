# Linkpii Church Management

One project, one Render service: the **API** (Node + Express + MongoDB, in `backend/`) and the **website** (Next.js, in `frontend/`) are deployed together. The Express server answers `/api/*` and `/health` itself and hands every other address to the website, so there is a single address (e.g. `https://linkpiichurch.com`) and no CORS setup.

```
linkpii-church/
├─ backend/    Express API  (src/server.js is the entry point)
├─ frontend/   Next.js website
├─ package.json  root scripts used by Render
└─ render.yaml   Render Blueprint (one web service)
```

## Deploy on Render

1. Put this folder in a **new GitHub repo** (the root of the repo = this folder).
2. Render dashboard → **New → Blueprint** → choose the repo. Render reads `render.yaml` and asks for the secret values below.
   *Or* reuse your existing backend service: Settings → point it at the new repo, set **Build Command** `npm run build` and **Start Command** `npm start`, **Health Check Path** `/health`, and add `NODE_VERSION=22`. Its existing environment variables carry over.
3. Environment variables (copy the values from your current backend service):

| Variable | Notes |
|---|---|
| `MONGODBLK_URI` | MongoDB Atlas connection string (this project's historical name; `MONGODB_URI` also works) |
| `JWT_SECRET` | **Same value as today**, or everybody is signed out |
| `FRONTEND_URL` | Public address first, e.g. `https://linkpiichurch.com`. Used for links in emails and the Paystack return page |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Password-reset / verification emails |
| `PAYSTACK_SECRET_KEY` | Billing |
| `BILLING_GRACE_DAYS` | Free-trial length, default 7 |
| `NODE_VERSION` | `22` (set by `render.yaml`) |

   `PAYSTACK_PLAN_CODE` and `PAYSTACK_PLAN_AMOUNT_GHS` are no longer used and can be deleted.
4. After the first deploy: open `https://<your-service>.onrender.com/health` — it should show `{"ok":true,...}` — then open the site itself.
5. **Custom domain:** Render → the service → Settings → Custom Domains → add `linkpiichurch.com` (and `www`), then change the DNS records at your domain provider as Render shows. Once it works, the old Netlify site can be turned off.
6. **Paystack webhook:** it must point at `https://linkpiichurch.com/api/billing/webhook` (or your `onrender.com` address). If it already pointed at the old backend address and you reused that service, nothing changes.
7. Android/Windows/Mac users who installed the app: nothing to do; it updates itself on the next visit.

Notes
- Build uses `npm ci` in both folders (with dev tools for the website build), then `next build`. If the build ever runs out of memory on a small plan, upgrade the plan for the build or set `NODE_OPTIONS=--max-old-space-size=450`.
- On Render's free plan the service sleeps when idle and the first request after a sleep is slow. Church check-in on a Sunday morning should use a paid (always-on) instance.
- The same address now serves the website and the API, so nothing needs `NEXT_PUBLIC_API_URL`.

## Run it on your computer

```bash
npm run install:all        # installs backend/ and frontend/
cp backend/.env.example backend/.env   # then fill in MONGODBLK_URI and JWT_SECRET
npm run seed               # demo church + admin (local use only)

npm run dev:api            # API on http://localhost:4000
npm run dev:web            # website on http://localhost:3000 (calls the API on :4000)
```

To try the single-server production setup locally:

```bash
npm run build && npm start   # everything on http://localhost:4000
```

Create the platform-admin login (used on `/platform`): set `PLATFORM_ADMIN_NAME/USERNAME/PASSWORD` in `backend/.env`, then `npm run seed:platform-admin`.

More detail: `backend/README.md` (API), `frontend/README.md` (website).
