const express = require("express");
const Church = require("../models/Church");
const User = require("../models/User");
const Subscription = require("../models/Subscription");
const Invoice = require("../models/Invoice");
const { requireAuth, requireAdmin } = require("../middleware/auth");
const { getBillingAccess } = require("../middleware/billingAccess");
const paystack = require("../lib/paystack");
const { pricingForChurch, priceForCount } = require("../lib/pricing");

const router = express.Router();

// PRICING: the monthly price depends on how many members the church has
// (tiers in lib/pricing.js — GH₵250 up to 50, 350 for 51–100, 450 for
// 101–150, 550 for 151–200, then +100 for every further 50). It is worked out fresh at the moment a church
// pays, never stored as "the church's price". Because of that, card
// payments are NOT attached to a Paystack Plan any more: a plan charges one
// fixed amount forever, which would keep billing a growing church its old
// price. Every month the church pays again (card or mobile money) and is
// charged the tier it is in that day.

// NOTE on enforcement: a church gets BILLING_GRACE_DAYS (default 7 — one
// week) free from its own signup date before any write (checking someone
// in, adding a member, recording a tithe, etc.) requires an active paid
// period — see middleware/billingAccess.js, which every data-mutating
// router now calls after requireAuth. Reads are never blocked: an
// expired-trial church can still see everything it already has, it just
// can't create or change anything new until it pays. This file's own
// routes (/status, /checkout, /verify, /webhook) are deliberately exempt
// from that same check — an expired-trial admin obviously still needs to
// be able to see their status and actually pay.

async function getOrCreateSubscription(churchId) {
  let sub = await Subscription.findOne({ churchId });
  if (!sub) {
    // `amount` is only a record of the last price this church was charged
    // (what is charged next is always worked out fresh — see above).
    sub = await Subscription.create({ churchId, amount: priceForCount(0), status: "trialing" });
  }
  return sub;
}

function serializeSubscription(sub, pricing) {
  // A paid month that has run out is not "active" any more, whatever status
  // string was stored when it was paid.
  const lapsed =
    sub.status === "active" && (!sub.currentPeriodEnd || sub.currentPeriodEnd <= new Date());
  return {
    status: lapsed ? "unpaid" : sub.status,
    // What the church would pay if it paid today, not a stale stored number.
    amount: pricing ? pricing.amount : sub.amount,
    currentPeriodEnd: sub.currentPeriodEnd,
    lastPaymentMethod: sub.lastPaymentMethod,
    autoRenews: !!sub.paystackSubscriptionCode,
  };
}

function serializeInvoice(inv) {
  return {
    id: inv.id,
    amount: inv.amount,
    status: inv.status,
    method: inv.method,
    periodEnd: inv.periodEnd,
    paidAt: inv.paidAt,
    note: inv.note,
    createdAt: inv.createdAt,
  };
}

router.get("/status", requireAuth, requireAdmin, async (req, res) => {
  const [sub, invoices, access, pricing] = await Promise.all([
    getOrCreateSubscription(req.user.churchId),
    Invoice.find({ churchId: req.user.churchId }).sort({ createdAt: -1 }).limit(20),
    getBillingAccess(req.user.churchId),
    pricingForChurch(req.user.churchId),
  ]);
  res.json({
    subscription: serializeSubscription(sub, pricing),
    pricing: {
      memberCount: pricing.memberCount,
      amount: pricing.amount,
      tier: pricing.tier,
      tiers: pricing.tiers,
      above: pricing.above,
    },
    invoices: invoices.map(serializeInvoice),
    restricted: access.restricted,
    trialEndsAt: access.trialEndsAt,
  });
});

// Starts a Paystack hosted checkout. The signed-in ADMIN's own email (not
// a church-level field) is what Paystack sends a receipt to, since that's
// the authenticated person actually paying — see /api/auth/profile for
// where that email is set.
router.post("/checkout", requireAuth, requireAdmin, async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user?.email) {
    return res.status(400).json({
      error: "Add your email in Settings → Your account before paying — Paystack needs one to send a receipt to.",
    });
  }

  const church = await Church.findById(req.user.churchId);
  if (!church) return res.status(404).json({ error: "Church not found." });

  const sub = await getOrCreateSubscription(req.user.churchId);
  // The price is decided HERE, on the server, from the church's real member
  // count — never taken from anything the browser sends.
  const pricing = await pricingForChurch(req.user.churchId);
  const amount = pricing.amount;
  const reference = `linkpii_${church.slug}_${Date.now()}`;
  const frontendBase = (process.env.FRONTEND_URL || "http://localhost:3000").split(",")[0].trim();

  let init;
  try {
    init = await paystack.initializeTransaction({
      email: user.email,
      amountSubunit: Math.round(amount * 100),
      currency: "GHS",
      reference,
      callbackUrl: `${frontendBase}/admin/billing?reference=${reference}`,
      // No planCode on purpose — see the PRICING note at the top of this file.
      metadata: {
        churchId: String(church.id),
        churchSlug: church.slug,
        memberCount: pricing.memberCount,
        tier: `${pricing.tier.min}${pricing.tier.max ? `-${pricing.tier.max}` : "+"}`,
      },
    });
  } catch (err) {
    return res.status(502).json({ error: `Couldn't start checkout: ${err.message}` });
  }

  // Paystack's own API normally throws (caught above) on anything wrong
  // with the request itself, but a response that comes back 200/status:true
  // with no usable checkout link (a misconfigured account, an unexpected
  // response shape) wouldn't — checked explicitly so that case surfaces as
  // a clear error instead of a frontend redirect to `undefined` that looks
  // like the button silently did nothing.
  if (!init?.data?.authorization_url) {
    return res.status(502).json({
      error: "Paystack didn't return a checkout link. Check PAYSTACK_SECRET_KEY is set correctly on Render and try again.",
    });
  }

  sub.amount = amount;
  await sub.save();
  await Invoice.create({
    churchId: church.id,
    amount,
    status: "pending",
    paystackReference: reference,
    note: `${pricing.memberCount} members — GH₵${amount}/month tier`,
  });

  res.json({ authorizationUrl: init.data.authorization_url, reference });
});

// Shared by the webhook handler and the /verify fallback route below, so a
// church never gets stuck "pending" just because Paystack's webhook was
// delayed or never arrived — both call this with the same reference, and
// it's a no-op the second time (an already-"paid" invoice is left alone).
async function finalizeTransaction(reference) {
  const invoice = await Invoice.findOne({ paystackReference: reference });
  if (!invoice) return null; // not a reference this app created — never throw on an unknown one
  if (invoice.status === "paid") return invoice; // idempotent — already processed

  const verified = await paystack.verifyTransaction(reference);
  const data = verified.data;
  if (!data) return invoice;

  if (data.status !== "success") {
    invoice.status = "failed";
    await invoice.save();
    return invoice;
  }

  // Never grant a month for less than the price this invoice was raised at
  // (Paystack reports the amount actually paid in pesewas).
  if (Number.isFinite(data.amount) && data.amount < Math.round(invoice.amount * 100)) {
    invoice.status = "failed";
    invoice.note = `${invoice.note ? invoice.note + " — " : ""}Paid amount was less than GH₵${invoice.amount}.`;
    await invoice.save();
    return invoice;
  }

  const method = data.channel === "mobile_money" ? "mobile_money" : data.channel === "card" ? "card" : "manual";
  const now = new Date();
  const periodEnd = new Date(now);
  periodEnd.setMonth(periodEnd.getMonth() + 1);

  invoice.status = "paid";
  invoice.method = method;
  invoice.paidAt = now;
  invoice.periodStart = now;
  invoice.periodEnd = periodEnd;
  await invoice.save();

  const sub = await getOrCreateSubscription(invoice.churchId);
  sub.status = "active";
  sub.currentPeriodEnd = periodEnd;
  sub.lastPaymentMethod = method;
  if (data.customer?.customer_code) sub.paystackCustomerCode = data.customer.customer_code;
  // A church that set up card auto-renewal under the old single-price plan
  // keeps its code on file; new payments no longer create one (no plan is
  // attached at checkout — see the PRICING note at the top).
  if (method === "card" && data.plan_object?.plan_code) {
    sub.paystackSubscriptionCode = data.plan_object.plan_code;
  }
  await sub.save();

  return invoice;
}

// Called by the frontend right after Paystack redirects back to
// /admin/billing — a fallback in case the webhook hasn't landed yet. Safe
// to call more than once.
router.post("/verify", requireAuth, requireAdmin, async (req, res) => {
  const { reference } = req.body || {};
  if (!reference) return res.status(400).json({ error: "reference is required." });

  const invoice = await Invoice.findOne({ paystackReference: reference, churchId: req.user.churchId });
  if (!invoice) return res.status(404).json({ error: "No matching payment found." });

  try {
    await finalizeTransaction(reference);
  } catch (err) {
    return res.status(502).json({ error: `Couldn't verify payment: ${err.message}` });
  }

  const [sub, pricing] = await Promise.all([getOrCreateSubscription(req.user.churchId), pricingForChurch(req.user.churchId)]);
  res.json({ subscription: serializeSubscription(sub, pricing) });
});

// PUBLIC — called by Paystack's servers, never by the frontend. Mounted in
// server.js with express.raw() ahead of the normal express.json() parser
// specifically for this path, because signature verification needs the
// exact raw bytes Paystack signed.
router.post("/webhook", async (req, res) => {
  const signature = req.headers["x-paystack-signature"];
  if (!paystack.verifyWebhookSignature(req.body, signature)) {
    return res.status(401).json({ error: "Invalid signature." });
  }

  let event;
  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.status(400).json({ error: "Malformed payload." });
  }

  // Acknowledge immediately — Paystack retries on anything but a fast 2xx,
  // and finalizeTransaction is idempotent, so a slow or failed background
  // step here just gets corrected on Paystack's next retry or the
  // frontend's own /verify fallback call.
  res.status(200).json({ received: true });

  if (event.event === "charge.success" && event.data?.reference) {
    finalizeTransaction(event.data.reference).catch((err) => console.error("webhook finalize failed:", err));
  }
});

module.exports = router;
