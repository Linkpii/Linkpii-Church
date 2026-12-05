const express = require("express");
const rateLimit = require("express-rate-limit");
const SiteVisit = require("../models/SiteVisit");

const router = express.Router();

// Exclusive prefix (/api/visit, mounted in server.js BEFORE the shared
// "/api" routers — see the long comment on billingRoutes there for why
// mount order matters): this endpoint is public and unauthenticated, so it
// must never sit behind attendanceRoutes' blanket requireAuth.
//
// One global cap rather than a per-IP one on purpose: Render puts a proxy
// in front of this server, and without `trust proxy` configured every
// request can look like it comes from the same address, so a per-IP key
// would be either meaningless or a single shared bucket anyway. A flat
// ceiling is the honest version of that, and it bounds how fast anyone
// could bloat the collection with made-up visitor ids.
const visitLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  keyGenerator: () => "global",
  standardHeaders: false,
  legacyHeaders: false,
  handler: (req, res) => res.status(204).end(), // never tell the page anything went wrong
});

const VISITOR_ID = /^[A-Za-z0-9-]{8,64}$/;

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

// Fire-and-forget from the browser — always answers 204 so a counting hiccup
// can never surface as an error in the page.
router.post("/", visitLimiter, async (req, res) => {
  const { visitorId, path } = req.body || {};
  if (typeof visitorId !== "string" || !VISITOR_ID.test(visitorId)) {
    return res.status(204).end();
  }

  const update = { $inc: { views: 1 } };
  if (path === "/") update.$set = { sawLanding: true };

  try {
    await SiteVisit.findOneAndUpdate({ day: todayUtc(), visitorId }, update, { upsert: true });
  } catch (err) {
    // Two first-ever requests from the same visitor on the same day can race
    // each other's upsert into a duplicate-key error — harmless, the other
    // one already created the row. Anything else is also swallowed: this is
    // a counter, not something worth failing a page load over.
    if (err?.code !== 11000) console.error("visit counter failed:", err.message);
  }
  res.status(204).end();
});

module.exports = router;
