// NO LONGER USED: pricing is now by member count (src/lib/pricing.js) and card
// checkouts are not attached to a Paystack Plan. Kept only for reference.
//
// One-off helper — creates (or finds, if already created) the Paystack
// Plan that a CARD checkout attaches so Paystack auto-renews it monthly.
// Mobile money payments never use this (Paystack can't auto-renew momo),
// so this step is only required if you want card auto-renewal; checkout
// still works with PAYSTACK_PLAN_CODE left unset, it just won't auto-renew.
//
// Run with: npm run setup:paystack-plan
// Then set the printed plan code as PAYSTACK_PLAN_CODE on Render.
require("dotenv/config");
const paystack = require("../src/lib/paystack");

async function main() {
  const amountGhs = Number(process.env.PAYSTACK_PLAN_AMOUNT_GHS || 50);
  const name = "Linkpii Church Management — Monthly";
  const plan = await paystack.findOrCreatePlan({
    name,
    amountSubunit: Math.round(amountGhs * 100),
    interval: "monthly",
  });
  console.log(`Plan ready: "${plan.name}" — GH₵${amountGhs}/month`);
  console.log(`Set this on Render as PAYSTACK_PLAN_CODE=${plan.plan_code}`);
}

main().catch((err) => {
  console.error("Failed to set up the Paystack plan:", err.message);
  process.exit(1);
});
