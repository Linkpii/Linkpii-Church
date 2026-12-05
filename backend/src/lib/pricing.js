const Member = require("../models/Member");
const Child = require("../models/Child");

// Monthly price in GH₵, set by how many members a church has. The numbers
// here are the single source of truth: the Billing page, the Paystack
// checkout, the platform admin's manual "Paid" button, and the platform
// dashboard all read them from this file, so a price change is one edit.
//
// `max: null` means "and above". The first tier starts at 1 (a church with
// 0 members — e.g. one that has only just signed up — pays the first tier).
const PRICE_TIERS = [
  { min: 1, max: 50, amount: 100 },
  { min: 51, max: 100, amount: 200 },
  { min: 101, max: 200, amount: 250 },
  { min: 201, max: null, amount: 400 },
];

function tierForCount(count) {
  const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  return PRICE_TIERS.find((t) => t.max === null || n <= t.max);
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
    Member.countDocuments({ churchId }),
    Child.countDocuments({ churchId }),
  ]);
  return members + children;
}

async function pricingForChurch(churchId) {
  const memberCount = await countChurchMembers(churchId);
  const tier = tierForCount(memberCount);
  return { memberCount, amount: tier.amount, tier, tiers: PRICE_TIERS };
}

module.exports = { PRICE_TIERS, tierForCount, priceForCount, countChurchMembers, pricingForChurch };
