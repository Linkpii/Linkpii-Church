const path = require("path");
const fs = require("fs");
const { createRequire } = require("module");
// Load backend/.env no matter which folder the server was started from,
// then the usual .env in the current folder (existing behaviour).
require("dotenv").config({ path: path.resolve(__dirname, "../.env"), quiet: true });
require("dotenv/config");
const express = require("express");
const cors = require("cors");
const { connectDB } = require("./db");

const authRoutes = require("./routes/auth");
const churchRoutes = require("./routes/churches");
const memberRoutes = require("./routes/members");
const childRoutes = require("./routes/children");
const serviceRoutes = require("./routes/services");
const attendanceRoutes = require("./routes/attendance");
const venueRoutes = require("./routes/venue");
const analyticsRoutes = require("./routes/analytics");
const platformRoutes = require("./routes/platform");
const titheRoutes = require("./routes/tithes");
const assetRoutes = require("./routes/assets");
const levyRoutes = require("./routes/levies");
const withdrawalRoutes = require("./routes/withdrawals");
const visitorRoutes = require("./routes/visitors");
const billingRoutes = require("./routes/billing");
const visitRoutes = require("./routes/visits");

const app = express();

// Comma-separated list of allowed frontend origins, e.g.
// FRONTEND_URL=https://linkpiichurch.com,http://localhost:3000
const allowedOrigins = (process.env.FRONTEND_URL || "http://localhost:3000")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// Render tells every service its own public address; trust it too so the
// onrender.com URL works before a custom domain is pointed at the service.
if (process.env.RENDER_EXTERNAL_URL) allowedOrigins.push(process.env.RENDER_EXTERNAL_URL.replace(/\/$/, ""));

// The website is now served by THIS server (see "Website" below), so its own
// requests are same-origin. Browsers still send an Origin header on those
// POST/PATCH calls, so a request whose Origin is this very host is always
// allowed; every other origin must be listed in FRONTEND_URL (e.g. local dev
// on http://localhost:3000).
app.use(
  cors((req, callback) => {
    const origin = req.header("Origin");
    let sameHost = false;
    try {
      sameHost = !!origin && new URL(origin).host === req.get("host");
    } catch {
      /* malformed Origin: not same-origin */
    }
    // No Origin at all: curl, server-to-server, health checks, Paystack's webhook.
    if (!origin || sameHost || allowedOrigins.includes(origin)) return callback(null, { origin: true });
    callback(new Error("Not allowed by CORS"));
  })
);
// Paystack's webhook signature is an HMAC over the EXACT raw request bytes
// (see lib/paystack.js's verifyWebhookSignature) — this has to run before
// express.json() below, and only for this one path, so Paystack's webhook
// body reaches routes/billing.js as an untouched Buffer instead of
// already-parsed-and-reserialized JSON (which would never match the
// signature). Every other route still gets the normal parsed JSON body.
app.use("/api/billing/webhook", express.raw({ type: "application/json" }));

// Default (100kb) is too small for a bulk member-import batch (a few
// hundred rows of profile fields easily exceeds it) — 2mb comfortably fits
// the largest batch the frontend sends per request while still bounding
// how much any single request can make the server parse.
app.use((req, res, next) => {
  if (req.path === "/api/billing/webhook") return next(); // already raw-parsed above
  return express.json({ limit: "2mb" })(req, res, next);
});

// `features` is a small, deliberately manual checklist — not auto-derived
// from anything — of behavior changes that are otherwise invisible from
// outside the server (a client can't tell "old venue-verify contract" from
// "new one" except by trying it and seeing which fields it wants). Visiting
// this in a browser or `curl`ing it after a deploy is the fast way to
// confirm Render is actually running the code you just pushed, without
// needing to exercise the full check-in flow to find out.
app.get("/health", (req, res) =>
  res.json({
    ok: true,
    features: [
      "multi-tenant",
      "venue-phone-checkin",
      "service-analytics",
      "service-demographics",
      "admin-only-qr-checkin",
      "admin-checkin-no-gps-required",
      "service-present-absent-roster",
      "service-roster-named-lists",
      "platform-admin-dashboard",
      "password-reset",
      "church-contact-phone",
      "email-verification-before-signin",
      "member-tithes",
      "church-asset-inventory",
      "named-levies-with-progress",
      "visitor-directory-and-conversion",
      "paystack-billing",
      "trial-expiry-write-enforcement",
      "site-visit-counter",
      "offline-checkin-sync",
      "member-count-tiered-pricing",
      "tithe-and-levy-withdrawals",
    ],
  })
);

// Public visitor counter — exclusive prefix, mounted ahead of the shared
// "/api" routers on purpose (same reasoning as billingRoutes below): it has
// no auth, and attendanceRoutes' blanket requireAuth would otherwise reject
// it before it ran.
app.use("/api/visit", visitRoutes);
app.use("/api/auth", authRoutes);
app.use("/api", churchRoutes);
app.use("/api/members", memberRoutes);
app.use("/api/children", childRoutes);
app.use("/api/services", serviceRoutes);
// Mounted here — BEFORE attendanceRoutes/venueRoutes just below — even
// though it reads oddly out of order. attendanceRoutes is mounted on the
// shared "/api" prefix with its own blanket write-restriction middleware
// (router.use(requireActiveBillingForWrites), with no path scoping), which
// Express runs on ANY "/api/*" write request that reaches it — including
// ones meant for a completely different router — before it ever checks
// whether one of attendanceRoutes' own routes actually matches. With
// billingRoutes mounted after attendanceRoutes (as it originally was), a
// trial-expired church could never actually pay: clicking "Pay now" hit
// attendanceRoutes' blanket trial check first, got a 402, and never reached
// this router's own /checkout handler — even though /checkout was written
// to deliberately never block payment (see the comment in routes/billing.js
// itself). Mounting billingRoutes earlier, so it gets first look at
// "/api/billing/*", fixes that. See the "Exclusive prefix" comments on
// analyticsRoutes/platformRoutes below for the general version of this
// Express gotcha — same root cause, just not yet user-visible for those.
//
// This router mixes authenticated routes (/status, /checkout, /verify) with
// one deliberately PUBLIC route (/webhook, called by Paystack's own
// servers) — each route guards itself individually rather than a blanket
// router.use(requireAuth), which is why this one never had the
// "router.use(requireAuth, ...)" pattern attendanceRoutes/analyticsRoutes/
// platformRoutes use.
app.use("/api/billing", billingRoutes);
app.use("/api", attendanceRoutes);
app.use("/api", venueRoutes);
// Exclusive prefix — analyticsRoutes owns "/api/analytics" and nothing else,
// so its router.use(requireAuth) can never accidentally gate a route from
// another router the way it would on a shared prefix like "/api".
app.use("/api/analytics", analyticsRoutes);
// Exclusive prefix, same reasoning as analyticsRoutes above — platformRoutes
// owns "/api/platform" and nothing else, so its own router.use(requireAuth,
// requirePlatformAdmin) can never accidentally gate an unrelated route.
app.use("/api/platform", platformRoutes);
app.use("/api/tithes", titheRoutes);
app.use("/api/assets", assetRoutes);
app.use("/api/levies", levyRoutes);
app.use("/api/withdrawals", withdrawalRoutes);
app.use("/api/visitors", visitorRoutes);

// Unknown API paths answer with JSON, never with a web page.
app.use("/api", (req, res) => {
  res.status(404).json({ error: "Not found." });
});

// ---- Website ----------------------------------------------------------------
// One service serves both the API (above) and the Next.js website. Everything
// that is not /api/* or /health is handed to Next. It switches on only when
// the website has been built (frontend/.next exists), so running the API on
// its own while developing (`npm run dev` in backend/) works exactly as
// before. Set SERVE_WEB=false to force API-only.
const FRONTEND_DIR = path.resolve(__dirname, "../../frontend");
const serveWeb =
  process.env.SERVE_WEB !== "false" && fs.existsSync(path.join(FRONTEND_DIR, ".next", "BUILD_ID"));
let webReady = Promise.resolve();
if (serveWeb) {
  // `next` lives in frontend/node_modules, so resolve it from there.
  const next = createRequire(path.join(FRONTEND_DIR, "package.json"))("next");
  const web = next({ dev: false, dir: FRONTEND_DIR });
  const handleWeb = web.getRequestHandler();
  webReady = web.prepare();
  app.all("/{*splat}", (req, res) => handleWeb(req, res));
}

app.use((req, res) => {
  res.status(404).json({ error: "Not found." });
});

// Centralized error handler — catches anything thrown/rejected in a route
// (Express 5 forwards rejected async handlers here automatically).
app.use((err, req, res, next) => {
  if (err?.message === "Not allowed by CORS") {
    return res.status(403).json({ error: "Not allowed by CORS." });
  }
  console.error(err);
  res.status(500).json({ error: "Something went wrong on our end." });
});

const PORT = process.env.PORT || 4000;

Promise.all([connectDB(), webReady]).then(() => {
  app.listen(PORT, () =>
    console.log(
      `Linkpii Church Management listening on :${PORT} (${serveWeb ? "API + website" : "API only"})`
    )
  );
});
