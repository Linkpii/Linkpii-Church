const Member = require("../models/Member");
const Child = require("../models/Child");

// Monthly price in GH₵, set by how many members a church has. The numbers
// here are the single source of truth: the Billing page, the Paystack
// checkout, the platform admin's manual "Paid" button, and the platform
// dashboard all read them from this file, so a price change is one edit.
//
// The first tier starts at 1 (a church with 0 members — e.g. one that has
// only just signed up — pays the first tier). Up to 200 people there are four
// fixed tiers; above 200 there is no top tier: every further block of 50
// people adds STEP_PRICE (201–250 = GH₵650, 251–300 = GH₵750, and so on).
const BASE_TIERS = [
  { min: 1, max: 50, amount: 250 },
  { min: 51, max: 100, amount: 350 },
  { min: 101, max: 150, amount: 450 },
  { min: 151, max: 200, amount: 550 },
];
const STEP_SIZE = 50;
const STEP_PRICE = 100;
const TOP_TIER = BASE_TIERS[BASE_TIERS.length - 1];

// The table shown to churches: the four fixed tiers, then one open-ended row
// ("201 and above", starting at its first price — see `above` below).
const PRICE_TIERS = [
  ...BASE_TIERS,
  { min: TOP_TIER.max + 1, max: null, amount: TOP_TIER.amount + STEP_PRICE },
];

function tierForCount(count) {
  const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  const base = BASE_TIERS.find((t) => n <= t.max);
  if (base) return base;
  // Above the top fixed tier: work out which block of 50 the church is in.
  const blocks = Math.ceil((n - TOP_TIER.max) / STEP_SIZE);
  return {
    min: TOP_TIER.max + (blocks - 1) * STEP_SIZE + 1,
    max: TOP_TIER.max + blocks * STEP_SIZE,
    amount: TOP_TIER.amount + blocks * STEP_PRICE,
  };
}

function priceForCount(count) {
  return tierForCount(count).amount;
}

// "Members" here means EVERY person on the church's books: adults and
// children, active or deactivated. (Deliberately the whole list — a church
// can't move down a tier by deactivating people, and it matches what the
// church sees as its total.) Counted fresh each time, so the price always
// reflects the church as it is on the day it pays.
async function countChurchMembers(churchId) {
  const [members, children] = await Promise.all([
    // People moved to the visitors list are no longer members, so they are not billed for.
    Member.countDocuments({ churchId, movedToVisitorId: null }),
    Child.countDocuments({ churchId }),
  ]);
  return members + children;
}

async function pricingForChurch(churchId) {
  const memberCount = await countChurchMembers(churchId);
  const tier = tierForCount(memberCount);
  return { memberCount, amount: tier.amount, tier, tiers: PRICE_TIERS, above: { stepSize: STEP_SIZE, stepPrice: STEP_PRICE } };
}

module.exports = { PRICE_TIERS, BASE_TIERS, STEP_SIZE, STEP_PRICE, tierForCount, priceForCount, countChurchMembers, pricingForChurch };
