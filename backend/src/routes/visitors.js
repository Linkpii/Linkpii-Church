const express = require("express");
const Visitor = require("../models/Visitor");
const Member = require("../models/Member");
const Attendance = require("../models/Attendance");
const Church = require("../models/Church");
const { requireAuth } = require("../middleware/auth");
const { requireActiveBillingForWrites } = require("../middleware/billingAccess");
const { newQrToken } = require("../lib/utils");
const { phonesMatch } = require("../lib/attendance");
const { PROFILE_KEYS, readOptionalFields } = require("../lib/profileFields");

const router = express.Router();

router.use(requireAuth);
// Blocks a write (add a visitor, convert to member, etc.) once a
// church's one-week trial has passed with no active payment — reads
// still work.
router.use(requireActiveBillingForWrites);

function serialize(v) {
  return {
    id: v.id,
    name: v.name,
    phone: v.phone,
    email: v.email,
    notes: v.notes,
    gender: v.gender ?? null,
    maritalStatus: v.maritalStatus ?? null,
    jobStatus: v.jobStatus ?? null,
    department: v.department ?? null,
    emergencyContactName: v.emergencyContactName ?? null,
    emergencyContactPhone: v.emergencyContactPhone ?? null,
    address: v.address ?? null,
    numberOfChildren: v.numberOfChildren ?? null,
    status: v.status,
    convertedMemberId: v.convertedMemberId,
    convertedAt: v.convertedAt,
    createdAt: v.createdAt,
  };
}

const DEFAULT_MIN_SERVICES = 4;

// How many different services a visitor must attend before an usher can move
// them to the member list (set per church in Settings; 0 = no waiting).
async function requiredServicesFor(churchId) {
  const church = await Church.findById(churchId).select("visitorMinServices").catch(() => null);
  const n = church?.visitorMinServices;
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MIN_SERVICES;
}

// Counts the DIFFERENT services each visitor has been checked in to. Visitor
// check-ins are matched to a visitor by phone number (the same tolerant match
// used when converting), so a visitor with no phone number counts as 0.
// Returns Map<visitorId, number>.
async function servicesAttendedByVisitor(churchId, visitors) {
  const counts = new Map(visitors.map((v) => [String(v.id), 0]));
  const withPhone = visitors.filter((v) => v.phone);
  if (withPhone.length === 0) return counts;
  const rows = await Attendance.find({ churchId, memberId: null, visitorPhone: { $ne: null } }).select(
    "serviceId visitorPhone"
  );
  for (const v of withPhone) {
    const services = new Set();
    for (const row of rows) {
      if (phonesMatch(v.phone, row.visitorPhone)) services.add(String(row.serviceId));
    }
    counts.set(String(v.id), services.size);
  }
  return counts;
}

function withProgress(v, counts, required, role) {
  const attended = counts.get(String(v.id)) ?? 0;
  return {
    ...serialize(v),
    servicesAttended: attended,
    requiredServices: required,
    eligible: attended >= required,
    // Only a church admin may move a visitor before they've attended enough services.
    canOverride: role === "admin",
  };
}

// Fetches a visitor by id, but ONLY if it belongs to the caller's church —
// same findOwnX pattern used everywhere else in this codebase (members,
// tithes, assets, levies): "not found" and "found but someone else's
// church" return identically, so a cross-tenant probe can't tell them
// apart.
async function findOwnVisitor(id, churchId) {
  const visitor = await Visitor.findById(id).catch(() => null);
  if (!visitor || String(visitor.churchId) !== String(churchId)) return null;
  return visitor;
}

// GET /api/visitors?status=visiting|converted
router.get("/", async (req, res) => {
  const filter = { churchId: req.user.churchId };
  if (req.query.status === "visiting" || req.query.status === "converted") {
    filter.status = req.query.status;
  }
  const visitors = await Visitor.find(filter).sort({ createdAt: -1 });
  const waiting = visitors.filter((v) => v.status === "visiting");
  const [required, counts] = await Promise.all([
    requiredServicesFor(req.user.churchId),
    servicesAttendedByVisitor(req.user.churchId, waiting),
  ]);
  res.json({
    requiredServices: required,
    visitors: visitors.map((v) => (v.status === "visiting" ? withProgress(v, counts, required, req.user.role) : serialize(v))),
  });
});

router.get("/:id", async (req, res) => {
  const visitor = await findOwnVisitor(req.params.id, req.user.churchId);
  if (!visitor) return res.status(404).json({ error: "Visitor not found." });
  const [required, counts] = await Promise.all([
    requiredServicesFor(req.user.churchId),
    servicesAttendedByVisitor(req.user.churchId, [visitor]),
  ]);
  res.json({ visitor: withProgress(visitor, counts, required, req.user.role) });
});

router.post("/", async (req, res) => {
  const name = String(req.body?.name || "").trim();
  if (!name) return res.status(400).json({ error: "Name is required." });

  const phone = String(req.body?.phone || "").trim();
  const email = String(req.body?.email || "").trim();
  const notes = String(req.body?.notes || "").trim();

  const [profile, errors] = readOptionalFields(req.body);
  if (errors.length) return res.status(400).json({ error: errors.join(" ") });

  const visitor = await Visitor.create({
    name,
    phone: phone || null,
    email: email || null,
    notes: notes || null,
    ...profile,
    churchId: req.user.churchId,
  });

  res.status(201).json({ visitor: serialize(visitor) });
});

router.patch("/:id", async (req, res) => {
  const visitor = await findOwnVisitor(req.params.id, req.user.churchId);
  if (!visitor) return res.status(404).json({ error: "Visitor not found." });

  if (req.body?.name !== undefined) {
    const name = String(req.body.name || "").trim();
    if (!name) return res.status(400).json({ error: "Name is required." });
    visitor.name = name;
  }
  if (req.body?.phone !== undefined) visitor.phone = String(req.body.phone || "").trim() || null;
  if (req.body?.email !== undefined) visitor.email = String(req.body.email || "").trim() || null;
  if (req.body?.notes !== undefined) visitor.notes = String(req.body.notes || "").trim() || null;

  // Profile details: only the ones the request actually sends are changed.
  const [profile, profileErrors] = readOptionalFields(req.body);
  if (profileErrors.length) return res.status(400).json({ error: profileErrors.join(" ") });
  for (const key of PROFILE_KEYS) {
    if (req.body?.[key] !== undefined) visitor[key] = profile[key];
  }

  await visitor.save();
  res.json({ visitor: serialize(visitor) });
});

router.delete("/:id", async (req, res) => {
  const visitor = await findOwnVisitor(req.params.id, req.user.churchId);
  if (!visitor) return res.status(404).json({ error: "Visitor not found." });
  await Visitor.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});

// Re-points any existing visitor-type attendance rows (method: "visitor",
// no memberId yet) whose visitorPhone tolerant-matches this visitor's own
// phone onto the newly created member — so a visitor's pre-membership
// check-in history (from the separate public QR self-check-in flow, or an
// admin's manual "add a walk-in visitor" check-in) shows up under their
// new member profile instead of being orphaned under a name/phone pair
// with no account. Deliberately leaves `method` as "visitor" (never
// rewritten to "manual"/"qr") and never touches checkedInByUserId/Name —
// same audit-log philosophy as the rest of this model: history records
// what actually happened, not what's true now. A duplicate-key clash
// (this member somehow already has an attendance row for that exact
// service) is skipped rather than thrown, matching insertAttendance's own
// handling of the same partial-unique-index constraint.
async function relinkVisitorAttendance(churchId, visitorPhone, memberId) {
  if (!visitorPhone) return 0;
  const candidates = await Attendance.find({ churchId, memberId: null, visitorPhone: { $ne: null } });
  let relinked = 0;
  for (const row of candidates) {
    if (!phonesMatch(visitorPhone, row.visitorPhone)) continue;
    row.memberId = memberId;
    row.visitorName = null;
    row.visitorPhone = null;
    try {
      await row.save();
      relinked += 1;
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  return relinked;
}

// POST /api/visitors/:id/convert-to-member
// Creates a new Member from this visitor's info (name/phone/email, plus
// any of the same optional profile fields /api/members itself accepts —
// all optional here too), marks the visitor "converted", and re-links any
// matching past visitor-attendance rows onto the new member. Rejects a
// visitor that's already been converted, rather than silently creating a
// second member from the same visitor entry.
router.post("/:id/convert-to-member", async (req, res) => {
  const visitor = await findOwnVisitor(req.params.id, req.user.churchId);
  if (!visitor) return res.status(404).json({ error: "Visitor not found." });
  if (visitor.status === "converted") {
    return res.status(400).json({ error: "This visitor has already been converted to a member." });
  }

  // A visitor must have attended enough different services first. Ushers have
  // to wait; a church admin can move someone sooner by confirming an override.
  const required = await requiredServicesFor(req.user.churchId);
  const counts = await servicesAttendedByVisitor(req.user.churchId, [visitor]);
  const attended = counts.get(String(visitor.id)) || 0;
  const overridden = attended < required && req.user.role === "admin" && req.body?.override === true;
  if (attended < required && !overridden) {
    const plural = (n) => `${n} service${n === 1 ? "" : "s"}`;
    const advice =
      req.user.role === "admin"
        ? " As church admin you can move them now by confirming the override."
        : " Please ask your church admin if they should be moved sooner.";
    const phoneHint = visitor.phone ? "" : " Add their phone number so their visits can be counted.";
    return res.status(403).json({
      error: `${visitor.name} has attended ${attended} of ${plural(required)} so far. A visitor can become a member after ${plural(required)}.${advice}${phoneHint}`,
      code: "not_enough_services",
      servicesAttended: attended,
      requiredServices: required,
    });
  }

  // Whatever is sent overrides; anything not sent carries over from the
  // visitor's own details, so nothing the church already learned is lost.
  const [given, errors] = readOptionalFields(req.body);
  if (errors.length) return res.status(400).json({ error: errors.join(" ") });
  const profile = {};
  for (const key of PROFILE_KEYS) profile[key] = req.body?.[key] !== undefined ? given[key] : visitor[key] ?? null;

  const name = String(req.body?.name || visitor.name || "").trim();
  if (!name) return res.status(400).json({ error: "Name is required." });
  const phone = req.body?.phone !== undefined ? String(req.body.phone || "").trim() : visitor.phone || "";
  const email = req.body?.email !== undefined ? String(req.body.email || "").trim() : visitor.email || "";

  const member = await Member.create({
    name,
    phone: phone || null,
    email: email || null,
    qrToken: newQrToken(),
    churchId: req.user.churchId,
    ...profile,
  });

  const relinkedCount = await relinkVisitorAttendance(req.user.churchId, visitor.phone, member.id);

  visitor.status = "converted";
  visitor.convertedMemberId = member.id;
  visitor.convertedAt = new Date();
  await visitor.save();

  res.status(201).json({
    visitor: serialize(visitor),
    member: {
      id: member.id,
      name: member.name,
      phone: member.phone,
      email: member.email,
      qrToken: member.qrToken,
    },
    relinkedAttendanceCount: relinkedCount,
    overridden,
  });
});

module.exports = router;
