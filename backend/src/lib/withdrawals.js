const TitheRecord = require("../models/TitheRecord");
const LevyContribution = require("../models/LevyContribution");
const Withdrawal = require("../models/Withdrawal");

// Money is summed in whole pesewas (cents) so 0.1 + 0.2 style rounding never
// shows up as a wrong balance or lets a withdrawal slip a pesewa over.
const toCents = (n) => Math.round(Number(n) * 100);
const fromCents = (c) => c / 100;
const sumCents = (rows) => rows.reduce((total, r) => total + toCents(r.amount), 0);

// How much a pool (all tithes, or one levy) has collected, how much of it has
// been withdrawn (reversed withdrawals don't count) and what is left.
// source: "tithe" | "levy"; levyId only for "levy".
async function getBalance(churchId, source, levyId = null) {
  const collectedRows =
    source === "tithe"
      ? await TitheRecord.find({ churchId }).select("amount")
      : await LevyContribution.find({ churchId, levyId }).select("amount");
  const withdrawnRows = await Withdrawal.find({
    churchId,
    source,
    levyId: source === "levy" ? levyId : null,
    status: "active",
  }).select("amount");
  const collected = sumCents(collectedRows);
  const withdrawn = sumCents(withdrawnRows);
  return {
    collected: fromCents(collected),
    withdrawn: fromCents(withdrawn),
    available: fromCents(collected - withdrawn),
  };
}

// Used before deleting/lowering a tithe or levy payment: would the pool still
// cover what has already been withdrawn afterwards? `removedCents` is how much
// the collected total would go DOWN by. Returns null if fine, or the balance
// to report if not.
async function wouldOverdraw(churchId, source, levyId, removedCents) {
  if (removedCents <= 0) return null;
  const b = await getBalance(churchId, source, levyId);
  return toCents(b.available) - removedCents < 0 ? b : null;
}

// One withdrawal at a time per pool, so two clicks (or two ushers' devices)
// arriving together can't both pass the balance check and overspend it. The
// app runs as a single server process, so an in-process queue is enough.
const queues = new Map();
function withPoolLock(key, task) {
  const prev = queues.get(key) || Promise.resolve();
  const run = prev.then(task, task);
  const tail = run.catch(() => {});
  queues.set(key, tail);
  tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return run;
}

module.exports = { toCents, fromCents, getBalance, wouldOverdraw, withPoolLock };
