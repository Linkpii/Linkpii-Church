const mongoose = require("mongoose");

// One row per church — the source of truth for whether a church's billing
// is current, replacing the bare Church.paymentStatus flag with something
// actually driven by Paystack. Church.paymentStatus/paymentNote/
// paymentUpdatedAt are left in place (the platform-admin manual-override
// route in routes/platform.js still writes them) as a fallback for a
// payment arranged outside Paystack entirely, e.g. a direct bank transfer
// — the two are independent today, nothing reconciles them automatically.
const subscriptionSchema = new mongoose.Schema({
  churchId: { type: mongoose.Schema.Types.ObjectId, ref: "Church", required: true, unique: true, index: true },

  // "trialing": never paid yet. "active": a payment currently covers
  // today. "past_due": currentPeriodEnd has passed, within the grace
  // window. "unpaid": past the grace window. Nothing in the app currently
  // restricts access based on this status — see routes/billing.js's doc
  // comment for why that's a deliberate, separate decision from just
  // tracking the status correctly.
  status: { type: String, enum: ["trialing", "active", "past_due", "unpaid"], default: "trialing" },

  // GH₵, monthly — captured from PAYSTACK_PLAN_AMOUNT_GHS the first time a
  // church subscribes, not a live lookup, so a later price change doesn't
  // silently reprice an already-subscribed church.
  amount: { type: Number, required: true },

  // Set once the first successful payment lands; null for a church that's
  // never paid at all.
  currentPeriodEnd: { type: Date, default: null },

  // Paystack identifiers — all null until the church's first checkout.
  paystackCustomerCode: { type: String, default: null },
  // Only ever set after a CARD payment that Paystack attached to a Plan —
  // this is what makes next month's charge automatic. Never set for a
  // mobile money payment, since Paystack doesn't support recurring momo
  // charges in Ghana (see the pre-launch checklist doc's "Payments &
  // subscription billing" section) — a momo-paying church pays again by
  // hand each month.
  paystackSubscriptionCode: { type: String, default: null },
  lastPaymentMethod: { type: String, enum: ["card", "mobile_money", "manual", null], default: null },

  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Subscription", subscriptionSchema);
