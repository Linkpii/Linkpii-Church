const express = require("express");
const Church = require("../models/Church");
const User = require("../models/User");
const Member = require("../models/Member");
const Child = require("../models/Child");
const Attendance = require("../models/Attendance");
const mongoose = require("mongoose");
const Subscription = require("../models/Subscription");
const Invoice = require("../models/Invoice");
const SiteVisit = require("../models/SiteVisit");
const { requireAuth, requirePlatformAdmin } = require("../middleware/auth");
const { pricingForChurch } = require("../lib/pricing");
const { buildTimeline } = require("../lib/paymentTimeline");
const { TRIAL_DAYS } = require("../middleware/billingAccess");

const router = express.Router();

// Exclusive prefix (/api/platform, mounted in server.js) — same
// router-mounting-safety rule as analyticsRoutes: a blanket router.use()
// auth gate is only safe here because nothing else shares this prefix.
// Every route below spans every church at once, unlike the rest of this
// API, which is always scoped to req.user.churchId.
router.use(requireAuth, requirePlatformAdmin);

async function serializeChurch(church) {
  const [memberCount, pricing, firstAdmin, subscription, seenUser, lastCheckIn] = await Promise.all([
    Member.countDocuments({ churchId: church.id, active: true }),
    pricingForChurch(church.id),
    User.findOne({ churchId: church.id, role: "admin" }).sort({ createdAt: 1 }),
    Subscription.findOne({ churchId: church.id }).select("currentPeriodEnd lastPaymentMethod"),
    // Whoever from this church used the app most recently.
    User.findOne({ churchId: church.id, lastSeenAt: { $ne: null } })
      .sort({ lastSeenAt: -1 })
      .select("name role lastSeenAt"),
    // Last attendance recorded — also covers the time before "last seen"
    // tracking existed, and members who check themselves in at the venue.
    Attendance.findOne({ churchId: church.id }).sort({ checkedInAt: -1 }).select("checkedInAt"),
  ]);
  // The REAL, ground-truth access window — whatever middleware/
  // billingAccess.js's getBillingAccess() actually checks for every write
  // request, whether it came from a real Paystack payment or the manual
  // "Paid" override below. paymentStatus/paymentNote above are just the
  // platform admin's own label; this is what the church can actually do.
  const paidUntil =
    subscription?.currentPeriodEnd && subscription.currentPeriodEnd > new Date()
      ? subscription.currentPeriodEnd
      : null;
  return {
    id: church.id,
    name: church.name,
    slug: church.slug,
    phone: church.phone,
    active: church.active,
    createdAt: church.createdAt,
    memberCount,
    // Everyone on the books (adults + children, active or not) — what the
    // price tier is based on — and the monthly price that works out to.
    peopleCount: pricing.memberCount,
    monthlyPrice: pricing.amount,
    // When anyone from the church last used the app (null = not since
    // tracking began), and who it was.
    lastSeenAt: seenUser ? seenUser.lastSeenAt : null,
    lastSeenBy: seenUser ? { name: seenUser.name, role: seenUser.role } : null,
    lastCheckInAt: lastCheckIn ? lastCheckIn.checkedInAt : null,
    adminName: firstAdmin ? firstAdmin.name : null,
    adminUsername: firstAdmin ? firstAdmin.username : null,
    adminEmail: firstAdmin ? firstAdmin.email : null,
    // The badge must reflect reality, not a label set once and forgotten:
    // a church only counts as "paid" while a payment (manual or Paystack)
    // actually covers today. The stored label stays "paid" after the month
    // runs out, so it is never trusted on its own here.
    paymentStatus: paidUntil ? "paid" : "unpaid",
    // Set when this church WAS paid but the period has since run out, so the
    // dashboard can say "ran out on <date>" instead of just "Unpaid".
    paymentLapsedOn:
      !paidUntil && subscription?.currentPeriodEnd && subscription.lastPaymentMethod
        ? subscription.currentPeriodEnd
        : null,
    paymentNote: church.paymentNote,
    paymentUpdatedAt: church.paymentUpdatedAt,
    paidUntil,
  };
}

router.get("/churches", async (req, res) => {
  const churches = await Church.find().sort({ createdAt: -1 });
  const serialized = await Promise.all(churches.map(serializeChurch));
  res.json({ churches: serialized });
});

// One church in full — what the platform admin sees when they click a church:
// who they are, what they owe, and a month-by-month record of what they paid.
// Read-only; changing a payment still goes through PATCH .../payment below.
router.get("/churches/:id", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "Church not found." });
  }
  const church = await Church.findById(req.params.id);
  if (!church) {
    return res.status(404).json({ error: "Church not found." });
  }

  const [summary, invoices, adultsTotal, adultsActive, childrenTotal, childrenActive, subscription] =
    await Promise.all([
      serializeChurch(church),
      Invoice.find({ churchId: church.id }).sort({ createdAt: -1 }).limit(500),
      Member.countDocuments({ churchId: church.id, movedToVisitorId: null }),
      Member.countDocuments({ churchId: church.id, active: true }),
      Child.countDocuments({ churchId: church.id }),
      Child.countDocuments({ churchId: church.id, active: true }),
      Subscription.findOne({ churchId: church.id }),
    ]);

  const timeline = buildTimeline({
    createdAt: church.createdAt,
    invoices,
    trialDays: TRIAL_DAYS,
  });
  const pricing = await pricingForChurch(church.id);
  const now = new Date();

  // One word for where the church stands right now.
  let standing;
  if (summary.paidUntil) standing = "paid";
  else if (now < timeline.summary.trialEndsAt) standing = "trial";
  else standing = "owing";

  res.json({
    church: summary,
    standing,
    trialEndsAt: timeline.summary.trialEndsAt,
    pricing: { amount: pricing.amount, tier: pricing.tier, memberCount: pricing.memberCount },
    people: {
      adults: adultsTotal,
      adultsActive,
      children: childrenTotal,
      childrenActive,
    },
    subscription: subscription
      ? {
          lastPaymentMethod: subscription.lastPaymentMethod,
          autoRenews: !!subscription.paystackSubscriptionCode,
        }
      : null,
    stats: timeline.summary,
    months: timeline.months,
    // Every billing attempt, newest first — including ones that were started
    // but never completed, which is useful when a church says "I paid".
    payments: invoices.map((inv) => ({
      id: inv.id,
      amount: inv.amount,
      status: inv.status,
      method: inv.method,
      paidAt: inv.paidAt,
      periodStart: inv.periodStart,
      periodEnd: inv.periodEnd,
      note: inv.note,
      createdAt: inv.createdAt,
    })),
  });
});

// --- Site visitors --------------------------------------------------------
// Counts of anonymous browsers that loaded the site (see models/SiteVisit.js
// and routes/visits.js). "Visitors" = distinct browsers in the window;
// "page views" = total pages those browsers loaded. A church's own staff
// opening their dashboard counts as visitors too — `landingVisitors` is the
// narrower number: distinct browsers that loaded the public home page.
function dayString(daysAgo) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

async function visitTotals(sinceDay) {
  const pipeline = [];
  if (sinceDay) pipeline.push({ $match: { day: { $gte: sinceDay } } });
  pipeline.push(
    {
      $group: {
        _id: "$visitorId",
        views: { $sum: "$views" },
        landing: { $max: { $cond: ["$sawLanding", 1, 0] } },
      },
    },
    {
      $group: {
        _id: null,
        visitors: { $sum: 1 },
        pageViews: { $sum: "$views" },
        landingVisitors: { $sum: "$landing" },
      },
    }
  );
  const [row] = await SiteVisit.aggregate(pipeline);
  return {
    visitors: row ? row.visitors : 0,
    pageViews: row ? row.pageViews : 0,
    landingVisitors: row ? row.landingVisitors : 0,
  };
}

router.get("/visits", async (req, res) => {
  const [today, last7, last30, allTime, dailyRows] = await Promise.all([
    visitTotals(dayString(0)),
    visitTotals(dayString(6)),
    visitTotals(dayString(29)),
    visitTotals(null),
    SiteVisit.aggregate([
      { $match: { day: { $gte: dayString(13) } } },
      { $group: { _id: "$day", visitors: { $sum: 1 }, pageViews: { $sum: "$views" } } },
    ]),
  ]);

  const byDay = new Map(dailyRows.map((r) => [r._id, r]));
  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const day = dayString(i);
    const row = byDay.get(day);
    daily.push({ day, visitors: row ? row.visitors : 0, pageViews: row ? row.pageViews : 0 });
  }

  res.json({ today, last7, last30, allTime, daily });
});

router.patch("/churches/:id/payment", async (req, res) => {
  const { paymentStatus, paymentNote } = req.body || {};
  if (!["paid", "unpaid"].includes(paymentStatus)) {
    return res.status(400).json({ error: 'paymentStatus must be "paid" or "unpaid".' });
  }

  const church = await Church.findById(req.params.id);
  if (!church) {
    return res.status(404).json({ error: "Church not found." });
  }

  const note = typeof paymentNote === "string" ? paymentNote.trim() || null : null;
  church.paymentStatus = paymentStatus;
  church.paymentNote = note;
  church.paymentUpdatedAt = new Date();
  await church.save();

  // Marking a church "paid" here is Linkpii's own manual payment path (a
  // bank transfer, cash, or anything else that never went through
  // Paystack) — it now actually GRANTS access, the same way a real
  // Paystack payment does: one calendar month, via the same
  // Subscription.currentPeriodEnd field getBillingAccess()
  // (middleware/billingAccess.js) already checks on every write request.
  // Before this, the "Paid" badge here was purely cosmetic — see
  // Subscription.js's own doc comment, which anticipated exactly this
  // wiring (the "manual" lastPaymentMethod value already existed for it)
  // but nothing ever connected it until now.
  if (paymentStatus === "paid") {
    // The invoice records what this church WOULD pay today by member count,
    // the same figure its own Billing page shows.
    const { amount } = await pricingForChurch(church.id);
    let sub = await Subscription.findOne({ churchId: church.id });
    if (!sub) {
      sub = await Subscription.create({ churchId: church.id, amount, status: "trialing" });
    }
    sub.amount = amount;
    const now = new Date();
    const periodEnd = new Date(now);
    periodEnd.setMonth(periodEnd.getMonth() + 1);
    sub.status = "active";
    sub.currentPeriodEnd = periodEnd;
    sub.lastPaymentMethod = "manual";
    await sub.save();

    await Invoice.create({
      churchId: church.id,
      amount,
      status: "paid",
      method: "manual",
      periodStart: now,
      periodEnd,
      paidAt: now,
      note: note || "Marked paid by platform admin",
    });
  } else {
    // "Unpaid" immediately revokes access ONLY when the church's currently
    // active period was itself granted manually (lastPaymentMethod ===
    // "manual") — e.g. undoing a mistaken "Paid" click a moment ago. A
    // period the church earned by actually paying through Paystack
    // (lastPaymentMethod "card"/"mobile_money") is never touched here —
    // this is a correction tool for the platform admin's own manual
    // overrides, not a way to cut off a genuinely paying church early.
    const sub = await Subscription.findOne({ churchId: church.id });
    if (sub && sub.lastPaymentMethod === "manual" && sub.currentPeriodEnd && sub.currentPeriodEnd > new Date()) {
      sub.currentPeriodEnd = new Date();
      sub.status = "unpaid";
      await sub.save();
    }
  }

  res.json({ church: await serializeChurch(church) });
});

module.exports = router;
