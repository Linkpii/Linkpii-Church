const express = require("express");
const Levy = require("../models/Levy");
const Withdrawal = require("../models/Withdrawal");
const { requireAuth, requireAdmin } = require("../middleware/auth");
const { requireActiveBillingForWrites } = require("../middleware/billingAccess");
const { todayIso } = require("../lib/utils");
const { toCents, fromCents, getBalance, withPoolLock } = require("../lib/withdrawals");

const router = express.Router();
router.use(requireAuth);
// Church money: admins only, for reading as well as writing.
router.use(requireAdmin);
router.use(requireActiveBillingForWrites);

function serialize(w) {
  return {
    id: w.id,
    source: w.source,
    levyId: w.levyId ? String(w.levyId) : null,
    levyName: w.levyName ?? null,
    amount: w.amount,
    date: w.date,
    reason: w.reason,
    collectedBy: w.collectedBy ?? null,
    recordedByName: w.recordedByName ?? null,
    status: w.status,
    reversedAt: w.reversedAt ?? null,
    reversedByName: w.reversedByName ?? null,
    reversalReason: w.reversalReason ?? null,
    createdAt: w.createdAt,
  };
}

const money = (n) => `GH₵${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function findOwnLevy(id, churchId) {
  const levy = await Levy.findById(id).catch(() => null);
  if (!levy || String(levy.churchId) !== String(churchId)) return null;
  return levy;
}

// Which pool a request is about: all tithes, or one of this church's levies.
// Returns { source, levy } or an { error, status }.
async function resolvePool(input, churchId) {
  const source = String(input?.source || "");
  if (source === "tithe") return { source, levy: null };
  if (source === "levy") {
    const levy = await findOwnLevy(String(input?.levyId || ""), churchId);
    if (!levy) return { error: "Levy not found.", status: 404 };
    return { source, levy };
  }
  return { error: "Choose whether this is from tithes or a levy.", status: 400 };
}

// GET /api/withdrawals?source=tithe            — the tithe pool
// GET /api/withdrawals?source=levy&levyId=<id> — one levy
// → { balance: { collected, withdrawn, available }, withdrawals: [newest first] }
router.get("/", async (req, res) => {
  const pool = await resolvePool(req.query, req.user.churchId);
  if (pool.error) return res.status(pool.status).json({ error: pool.error });
  const levyId = pool.levy ? pool.levy.id : null;
  const [balance, rows] = await Promise.all([
    getBalance(req.user.churchId, pool.source, levyId),
    Withdrawal.find({ churchId: req.user.churchId, source: pool.source, levyId }).sort({ date: -1, createdAt: -1 }).limit(200),
  ]);
  res.json({ balance, withdrawals: rows.map(serialize) });
});

// POST /api/withdrawals { source, levyId?, amount, date?, reason, collectedBy? }
// A reason is required and the amount can never exceed what is available.
router.post("/", async (req, res) => {
  const churchId = req.user.churchId;
  const pool = await resolvePool(req.body, churchId);
  if (pool.error) return res.status(pool.status).json({ error: pool.error });

  const amount = Number(req.body?.amount);
  const cents = toCents(amount);
  if (!Number.isFinite(amount) || cents <= 0) {
    return res.status(400).json({ error: "Amount must be a positive number." });
  }
  const reason = String(req.body?.reason || "").trim();
  if (reason.length < 3) return res.status(400).json({ error: "Please give a reason for this withdrawal." });
  if (reason.length > 500) return res.status(400).json({ error: "The reason is too long (500 characters at most)." });
  const date = String(req.body?.date || "").trim() || todayIso();
  if (!DATE.test(date) || Number.isNaN(new Date(date).getTime())) {
    return res.status(400).json({ error: "Enter a valid date." });
  }
  if (date > todayIso()) return res.status(400).json({ error: "The date can't be in the future." });
  const collectedBy = String(req.body?.collectedBy || "").trim().slice(0, 120) || null;

  const levyId = pool.levy ? pool.levy.id : null;
  const key = `${churchId}:${pool.source}:${levyId || ""}`;
  const result = await withPoolLock(key, async () => {
    const balance = await getBalance(churchId, pool.source, levyId);
    if (cents > toCents(balance.available)) {
      return {
        status: 400,
        body: {
          error:
            balance.available > 0
              ? `You can withdraw at most ${money(balance.available)} — that is all that is left.`
              : "There is no money left to withdraw.",
        },
      };
    }
    const doc = await Withdrawal.create({
      churchId,
      source: pool.source,
      levyId,
      levyName: pool.levy ? pool.levy.name : null,
      amount: fromCents(cents),
      date,
      reason,
      collectedBy,
      recordedBy: req.user.id,
      recordedByName: req.user.name || null,
    });
    return { status: 201, body: { withdrawal: serialize(doc), balance: await getBalance(churchId, pool.source, levyId) } };
  });
  res.status(result.status).json(result.body);
});

// POST /api/withdrawals/:id/reverse { reason }
// Undoes a mistaken withdrawal: the money goes back to the balance, and the
// entry stays in the history marked as reversed.
router.post("/:id/reverse", async (req, res) => {
  const churchId = req.user.churchId;
  const w = await Withdrawal.findById(req.params.id).catch(() => null);
  if (!w || String(w.churchId) !== String(churchId)) return res.status(404).json({ error: "Withdrawal not found." });
  const reason = String(req.body?.reason || "").trim();
  if (reason.length < 3) return res.status(400).json({ error: "Please say why you are reversing this withdrawal." });
  if (reason.length > 500) return res.status(400).json({ error: "The reason is too long (500 characters at most)." });

  const levyId = w.levyId ? String(w.levyId) : null;
  const key = `${churchId}:${w.source}:${levyId || ""}`;
  const result = await withPoolLock(key, async () => {
    const fresh = await Withdrawal.findById(w.id);
    if (!fresh || fresh.status === "reversed") {
      return { status: 400, body: { error: "This withdrawal has already been reversed." } };
    }
    fresh.status = "reversed";
    fresh.reversedAt = new Date();
    fresh.reversedBy = req.user.id;
    fresh.reversedByName = req.user.name || null;
    fresh.reversalReason = reason;
    await fresh.save();
    return { status: 200, body: { withdrawal: serialize(fresh), balance: await getBalance(churchId, fresh.source, levyId) } };
  });
  res.status(result.status).json(result.body);
});

module.exports = router;
