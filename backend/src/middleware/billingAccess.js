const Church = require("../models/Church");
const Subscription = require("../models/Subscription");

// One week by default — BILLING_GRACE_DAYS already existed in
// .env.example (added the fortieth round) but nothing read it until now.
// The trial clock starts from the CHURCH's own signup date
// (Church.createdAt), not whenever a Subscription row happens to get
// created (that only happens lazily, the first time /api/billing/status
// or /checkout is ever called) — so a church that never once opens the
// Billing page still correctly falls out of trial a week after signing up.
const TRIAL_DAYS = Number(process.env.BILLING_GRACE_DAYS) || 7;

function trialEndsAtFor(church) {
  return new Date(church.createdAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
}

// Returns { restricted, trialEndsAt } for a church. "restricted" means: the
// one-week trial window has passed AND there's no currently-active paid
// period covering today (Subscription.currentPeriodEnd in the future). A
// church that paid once and whose period later lapses (status
// "past_due"/"unpaid") is treated exactly the same as a church that never
// paid at all, once their trial window has also passed — the single thing
// that actually matters is "is today covered by trial or by a payment,"
// not which Subscription.status string got set along the way.
async function getBillingAccess(churchId) {
  const church = await Church.findById(churchId).select("createdAt");
  // A deleted/missing church shouldn't ever reach here (requireAuth's
  // token carries a churchId from a real signup), but fail OPEN rather
  // than 500 if it somehow does — this check exists to protect billing,
  // not to be a new way for an edge case to break the whole app.
  if (!church) return { restricted: false, trialEndsAt: null };

  const trialEndsAt = trialEndsAtFor(church);
  const now = new Date();
  if (now < trialEndsAt) return { restricted: false, trialEndsAt };

  const subscription = await Subscription.findOne({ churchId }).select("currentPeriodEnd");
  const periodCoversToday = !!(subscription?.currentPeriodEnd && subscription.currentPeriodEnd > now);
  return { restricted: !periodCoversToday, trialEndsAt };
}

// Express middleware — blocks a WRITE request (POST/PUT/PATCH/DELETE) from
// a church whose trial has ended with no active payment covering today.
// GET/HEAD/OPTIONS always pass through untouched: per explicit product
// decision, an expired-trial church keeps read access to its own existing
// data (the admin can still see members, services, past attendance,
// everything) — they just can't check anyone in, add a member, record a
// tithe, or make any other NEW change until they pay. A platform admin
// token carries no churchId at all and is never subject to this.
async function requireActiveBillingForWrites(req, res, next) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  if (!req.user?.churchId) return next();
  try {
    const { restricted } = await getBillingAccess(req.user.churchId);
    if (restricted) {
      return res.status(402).json({
        error: "Your one-week free trial has ended. Pay on the Billing page to keep making changes — you can still view your existing data.",
        code: "trial_expired",
      });
    }
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { getBillingAccess, requireActiveBillingForWrites, trialEndsAtFor, TRIAL_DAYS };
