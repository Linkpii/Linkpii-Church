const crypto = require("crypto");

const PAYSTACK_BASE = "https://api.paystack.co";

function secretKey() {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new Error("PAYSTACK_SECRET_KEY is not set — see .env.example.");
  return key;
}

async function paystackRequest(path, { method = "GET", body } = {}) {
  const res = await fetch(`${PAYSTACK_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.status === false) {
    const message = data?.message || `Paystack request failed (${res.status}).`;
    throw new Error(message);
  }
  return data;
}

// Starts a hosted-checkout transaction. Paystack's own payment page lets
// the payer choose card or mobile money, so this backend never has to
// handle OTP/3-D Secure/momo-PIN flows directly — see the Accept Payments
// docs (docs-v2.paystack.com) for why that's the recommended integration
// shape rather than the lower-level Charge API.
//
// `amountSubunit` must already be in the smallest currency unit — GH₵1.00
// is 100 (Paystack calls this "pesewas" for GHS, same idea as kobo for
// NGN; confirmed against Paystack's own Accept Payments docs, which state
// the amount is "in the subunit of the supported currency" and multiplied
// by 100 from the main unit). Passing a plain cedi amount here would
// charge 100× too little.
//
// Passing `planCode` attaches a Paystack Plan: if the payer completes
// checkout with a CARD, Paystack automatically creates a recurring
// Subscription against that card for future months. If they pay with
// mobile money, Paystack does NOT create a recurring subscription (momo
// can't auto-renew) — this becomes a one-time charge instead, and the
// caller is responsible for telling the two apart from the verify
// response's `channel` field (see routes/billing.js's finalizeTransaction).
async function initializeTransaction({ email, amountSubunit, currency, reference, callbackUrl, planCode, metadata }) {
  return paystackRequest("/transaction/initialize", {
    method: "POST",
    body: {
      email,
      amount: amountSubunit,
      currency,
      reference,
      callback_url: callbackUrl,
      plan: planCode || undefined,
      metadata,
    },
  });
}

async function verifyTransaction(reference) {
  return paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`);
}

// Idempotent — looks for an existing plan with the same name/amount/
// interval before creating one, so re-running scripts/setupPaystackPlan.js
// is always safe.
async function findOrCreatePlan({ name, amountSubunit, interval = "monthly" }) {
  const list = await paystackRequest(`/plan?name=${encodeURIComponent(name)}`);
  const existing = (list.data || []).find(
    (p) => p.name === name && p.amount === amountSubunit && p.interval === interval
  );
  if (existing) return existing;
  const created = await paystackRequest("/plan", {
    method: "POST",
    body: { name, amount: amountSubunit, interval },
  });
  return created.data;
}

// Paystack signs every webhook body with HMAC-SHA512 of the SECRET key —
// verifying this is the only thing standing between this endpoint and
// anyone on the internet POSTing a fake "payment succeeded" event. `raw`
// must be the exact, unparsed request body bytes (see server.js's
// express.raw() mount carved out specifically for this one route) —
// re-serializing already-parsed JSON before hashing produces a different
// signature and would reject every real webhook too.
function verifyWebhookSignature(raw, signatureHeader) {
  if (!signatureHeader || !raw) return false;
  const hash = crypto.createHmac("sha512", secretKey()).update(raw).digest("hex");
  return hash === signatureHeader;
}

module.exports = {
  initializeTransaction,
  verifyTransaction,
  findOrCreatePlan,
  verifyWebhookSignature,
};
