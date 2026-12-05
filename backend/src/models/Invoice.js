const mongoose = require("mongoose");

// One row per billing attempt — a church's own payment history, and the
// system of record the checkout/verify/webhook handlers in
// routes/billing.js write to (Subscription only ever holds the CURRENT
// state). Never deleted, so "pending"/"failed" rows stay visible too, not
// just successful payments.
const invoiceSchema = new mongoose.Schema({
  churchId: { type: mongoose.Schema.Types.ObjectId, ref: "Church", required: true, index: true },
  amount: { type: Number, required: true },
  status: { type: String, enum: ["pending", "paid", "failed"], default: "pending" },
  method: { type: String, enum: ["card", "mobile_money", "manual", null], default: null },
  paystackReference: { type: String, default: null, index: true },
  periodStart: { type: Date, default: null },
  periodEnd: { type: Date, default: null },
  paidAt: { type: Date, default: null },
  // Free-text note for a manually-recorded payment (the platform-admin
  // override path) — null for every Paystack-driven row.
  note: { type: String, default: null, trim: true },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Invoice", invoiceSchema);
