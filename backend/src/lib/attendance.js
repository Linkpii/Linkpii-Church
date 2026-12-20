const Member = require("../models/Member");
const Child = require("../models/Child");
const Service = require("../models/Service");
const Attendance = require("../models/Attendance");
const Church = require("../models/Church");
const Visitor = require("../models/Visitor");
const { PROFILE_KEYS, readOptionalFields } = require("./profileFields");
const { distanceMeters } = require("./geo");
const { signVenueToken, verifyVenueToken } = require("../middleware/auth");

function normalizePhone(raw) {
  return String(raw || "").replace(/\D/g, "");
}

// Compares phone numbers by their last 8 digits rather than requiring an
// exact string match — tolerant of spaces/dashes and of a member typing
// "024..." while the record on file has "+233 24..." (or vice versa),
// which is the single biggest source of false "identity mismatch"
// rejections in practice. Still requires both numbers be at least 8 digits,
// which is enough entropy to not be reasonably guessable.
function phonesMatch(a, b) {
  const da = normalizePhone(a);
  const db = normalizePhone(b);
  const TAIL = 8;
  if (da.length < TAIL || db.length < TAIL) return false;
  return da.slice(-TAIL) === db.slice(-TAIL);
}

// --- On-site check (GPS) --------------------------------------------------
//
// A phone's GPS is never exact: indoors, or right after the page opens, a fix
// can easily be 30–150 m off, and the phone itself reports how far off it may
// be (`accuracy`, in meters). Comparing only the reported point with the
// church's radius therefore turns people away who are standing inside it. So
// the check forgives the phone's own stated uncertainty (up to a cap): someone
// is "on site" when the circle their phone says they are in touches the radius.
// If the phone's fix is too vague to tell (accuracy worse than POOR), say so
// instead of claiming they are outside — that is a "try again outdoors"
// problem, not a "you are not here" one.
const MAX_ACCURACY_CREDIT_M = 150;
const POOR_ACCURACY_M = 300;

// Returns null when the person is within range, or a failure result.
function checkOnSite(church, lat, lng, accuracy) {
  const radius = Number.isFinite(church.radiusMeters) && church.radiusMeters > 0 ? church.radiusMeters : 200;
  const distance = distanceMeters(church.latitude, church.longitude, lat, lng);
  const acc = Number.isFinite(accuracy) && accuracy > 0 ? accuracy : 0;
  // A fix that vague (worse than POOR) earns no forgiveness: it can't tell us
  // where the person is, so being near the edge is not enough on its own.
  const credit = acc > POOR_ACCURACY_M ? 0 : Math.min(acc, MAX_ACCURACY_CREDIT_M);
  if (distance - credit <= radius) return null;
  return {
    ok: false,
    reason: acc > POOR_ACCURACY_M ? "low_accuracy" : "out_of_range",
    // Rounded, so the page can say "about 430 m away" without handing out a
    // precise measurement to anyone probing the check.
    distanceMeters: Math.round(distance / 10) * 10,
    radiusMeters: radius,
    accuracyMeters: acc ? Math.round(acc) : null,
  };
}

// "The active service" only ever means "the active service for THIS
// church" — multiple churches can each have one running at the same time,
// so churchId is required here, never optional.
async function getActiveService(churchId) {
  return Service.findOne({ status: "active", churchId });
}

// Finds the one active member in `churchId` whose phone number matches
// (by the same tolerant last-8-digit comparison used everywhere else),
// scoped to that church so a phone number can never resolve to a member of
// a different church. Loads only phone+name+_id — this runs on every venue
// self-check-in attempt, so it stays cheap even for a large congregation.
//
// Deliberately does NOT try to narrow the DB query with a regex on the
// phone field first — an earlier version did (`phone: { $regex: tail+'$' }`),
// but that's anchored on the raw stored string, so any formatting in a
// member's saved phone number (a space, a dash, a "+233" prefix instead of
// a leading 0) could make the last 8 CHARACTERS of the string not equal the
// last 8 DIGITS, silently excluding a real match before phonesMatch() ever
// got a chance to run its tolerant comparison. Filtering every active
// member of the church in JS is a little more work per request, but it's
// correct regardless of how phone numbers happen to be formatted in the
// database, and a single church's active-member count is small enough that
// this is still cheap.
async function findMemberByPhoneInChurch(churchId, phone) {
  const digits = normalizePhone(phone);
  if (digits.length < 8) return null;
  const candidates = await Member.find({ churchId, active: true }).select("_id name phone");
  return candidates.find((m) => phonesMatch(phone, m.phone)) || null;
}

// Shared by every check-in path: catches the duplicate-key error from the
// partial unique indexes (serviceId+memberId, serviceId+childId) as a
// graceful "already checked in" rather than a 500, in case of a race
// between two near-simultaneous check-ins of the same person.
async function insertAttendance(doc) {
  try {
    await Attendance.create(doc);
    return true;
  } catch (err) {
    if (err.code === 11000) return false; // duplicate — already checked in
    throw err;
  }
}

// Shared "does this person already have an attendance row for this service,
// otherwise insert one" logic, used by every check-in path regardless of
// whether it's a member or a child, or how they got here (QR, manual,
// venue). `who` is { memberId } or { childId } — exactly one is set.
async function recordCheckIn(service, name, method, who, extra = {}) {
  const filter = { serviceId: service.id, ...who };
  const existing = await Attendance.findOne(filter);
  if (existing) {
    return { ok: true, alreadyIn: true, memberName: name, serviceId: service.id, serviceName: service.name };
  }

  const inserted = await insertAttendance({
    serviceId: service.id,
    churchId: service.churchId,
    method,
    ...who,
    ...extra,
  });
  return { ok: true, alreadyIn: !inserted, memberName: name, serviceId: service.id, serviceName: service.name };
}

// Looks a QR token up across BOTH members and children — a child's personal
// QR code works everywhere a member's does (kiosk scan, or opening the
// /c/[token] link directly), since a young child obviously can't go through
// the venue self-check-in's phone-number identity check themselves.
//
// `expectedChurchId`, when given, restricts the lookup to that church —
// used by the admin-authenticated kiosk scan so it can never resolve a
// token belonging to a different church (even though qrTokens are random
// and globally unique in practice, this is the defense-in-depth check that
// makes it structurally impossible, not just unlikely). The public
// /c/[token] page (no login, just the personal QR itself) omits it — the
// token IS the credential there, and the church is derived FROM whichever
// record it resolves to, not asserted up front.
// `checkedInBy`, when given (`{ id, name }` of the signed-in admin/usher),
// is recorded on the attendance row — see the Attendance model comment.
// Omitted entirely by every self-service path.
function checkedInByExtra(checkedInBy) {
  return checkedInBy ? { checkedInByUserId: checkedInBy.id, checkedInByName: checkedInBy.name } : {};
}

async function checkInByToken(qrToken, expectedChurchId, checkedInBy) {
  const memberFilter = expectedChurchId ? { qrToken, churchId: expectedChurchId } : { qrToken };
  const member = await Member.findOne(memberFilter);
  if (member) {
    if (!member.active) return { ok: false, reason: "inactive_member" };
    const service = await getActiveService(member.churchId);
    if (!service) return { ok: false, reason: "no_active_service" };
    return recordCheckIn(service, member.name, "qr", { memberId: member.id }, checkedInByExtra(checkedInBy));
  }

  const childFilter = expectedChurchId ? { qrToken, churchId: expectedChurchId } : { qrToken };
  const child = await Child.findOne(childFilter);
  if (child) {
    if (!child.active) return { ok: false, reason: "inactive_member" };
    const service = await getActiveService(child.churchId);
    if (!service) return { ok: false, reason: "no_active_service" };
    return recordCheckIn(service, child.name, "qr", { childId: child.id }, checkedInByExtra(checkedInBy));
  }

  return { ok: false, reason: "invalid_token" };
}

// Admin/usher manual check-in from the dashboard — exactly one of memberId /
// childId is provided. This is the one path with no restriction on *whose*
// attendance can be recorded, which is intentional: it requires an
// authenticated admin/usher session (enforced by requireAuth on the route),
// and only an admin/usher is allowed to check in someone other than
// themselves or their own children. `churchId` (the admin's own) is
// required and re-verified against the service/member/child here — never
// trust that the memberId/childId/serviceId the client sent actually
// belongs to the caller's church.
async function checkInPersonManually({ memberId, childId, serviceId }, churchId, checkedInBy) {
  const service = await Service.findById(serviceId).catch(() => null);
  if (!service || String(service.churchId) !== String(churchId)) return { ok: false, reason: "no_active_service" };

  if (memberId) {
    const member = await Member.findById(memberId).catch(() => null);
    if (!member || String(member.churchId) !== String(churchId)) return { ok: false, reason: "invalid_token" };
    return recordCheckIn(service, member.name, "manual", { memberId: member.id }, checkedInByExtra(checkedInBy));
  }

  const child = await Child.findById(childId).catch(() => null);
  if (!child || String(child.churchId) !== String(churchId)) return { ok: false, reason: "invalid_token" };
  return recordCheckIn(service, child.name, "manual", { childId: child.id }, checkedInByExtra(checkedInBy));
}

// `extra` is optional: { clientId, checkedInAt } when the usher's device is
// (re)sending a walk-in it may already have sent. A clientId already on file
// for this church means "already saved" — the call returns without adding a
// second visitor row.
//
// `details` (optional): { email, notes, ...profile fields } the usher filled in
// on the walk-in form. When given, the person is also kept on the church's
// Visitors list (see saveWalkInToVisitorList) so the details aren't lost.
async function checkInVisitor(serviceId, visitorName, visitorPhone, churchId, checkedInBy, extra = {}, details = null) {
  const service = await Service.findById(serviceId).catch(() => null);
  if (!service || String(service.churchId) !== String(churchId)) {
    throw Object.assign(new Error("Service not found."), { status: 404 });
  }
  if (extra.clientId) {
    const existing = await Attendance.findOne({ churchId, clientId: extra.clientId });
    if (existing) return { alreadyIn: true };
  }
  try {
    await Attendance.create({
      serviceId,
      churchId,
      visitorName,
      visitorPhone: visitorPhone || null,
      method: "visitor",
      ...checkedInByExtra(checkedInBy),
      ...extra,
    });
  } catch (err) {
    if (err.code === 11000 && extra.clientId) return { alreadyIn: true };
    throw err;
  }
  if (details) {
    // The check-in itself is already saved; never fail it over the list entry.
    try {
      await saveWalkInToVisitorList(churchId, visitorName, visitorPhone, details);
    } catch (err) {
      console.error("saving walk-in to the visitor list failed:", err);
    }
  }
  return { alreadyIn: false };
}

// Puts a walk-in on the Visitors list (or adds to the entry they already
// have), so what the usher typed — email, notes, gender, address and so on —
// is kept and counts toward the "services attended" rule. Someone is "the same
// person" if their phone matches (last 8 digits) or, with no phone on either
// side, their name matches. An existing entry is only ever FILLED IN: details
// already on file are never overwritten by a walk-in form. Someone already
// converted to a member is left alone.
async function saveWalkInToVisitorList(churchId, name, phone, details) {
  const list = await Visitor.find({ churchId });
  const lowerName = String(name).trim().toLowerCase();
  const existing = list.find((v) =>
    phone ? v.phone && phonesMatch(phone, v.phone) : !v.phone && v.name.trim().toLowerCase() === lowerName
  );
  if (existing) {
    if (existing.status !== "visiting") return existing;
    let changed = false;
    for (const key of ["email", "notes", ...PROFILE_KEYS]) {
      const incoming = details[key];
      const blank = existing[key] === null || existing[key] === undefined || existing[key] === "";
      if (blank && incoming !== null && incoming !== undefined && incoming !== "") {
        existing[key] = incoming;
        changed = true;
      }
    }
    if (!existing.phone && phone) {
      existing.phone = phone;
      changed = true;
    }
    if (changed) await existing.save();
    return existing;
  }
  const doc = { churchId, name, phone: phone || null, email: details.email || null, notes: details.notes || null };
  for (const key of PROFILE_KEYS) doc[key] = details[key] ?? null;
  return Visitor.create(doc);
}

// Reads the extra walk-in fields from a request body / queued action.
// Returns [details, errors]; empty values become null.
function readWalkInDetails(body) {
  const [profile, errors] = readOptionalFields(body);
  const email = String(body?.email || "").trim().slice(0, 200);
  if (email && !/^\S+@\S+\.\S+$/.test(email)) errors.push("Enter a valid email address.");
  const notes = String(body?.notes || "").trim().slice(0, 1000);
  return [{ ...profile, email: email || null, notes: notes || null }, errors];
}

// --- Check-ins an usher's device saved while offline, sent later ---------
//
// Each queued item says WHICH service it was for (the one the usher had open
// at the time — never "whatever is active now", since it may have ended by
// the time the device reconnects) and WHEN it happened. The usher is whoever
// is signed in now and sending; items are always scoped to that usher's own
// church, exactly like the online scan/manual/visitor routes.
const CLIENT_ID = /^[A-Za-z0-9-]{8,64}$/;
const MAX_QUEUED_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function parseQueuedTime(raw) {
  const now = new Date();
  const t = new Date(raw);
  if (Number.isNaN(t.getTime()) || t > now) return { at: now }; // device clock wrong or missing: use "now"
  if (now - t > MAX_QUEUED_AGE_MS) return { tooOld: true };
  return { at: t };
}

async function syncQueuedCheckIn(item, churchId, checkedInBy) {
  const clientId = String(item?.clientId || "");
  const fail = (reason) => ({ clientId, status: "failed", reason });
  if (!CLIENT_ID.test(clientId)) return fail("invalid_request");

  const service = await Service.findById(String(item.serviceId || "")).catch(() => null);
  if (!service || String(service.churchId) !== String(churchId)) return fail("service_not_found");

  const when = parseQueuedTime(item.scannedAt);
  if (when.tooOld) return fail("too_old");

  const extra = { ...checkedInByExtra(checkedInBy), checkedInAt: when.at, clientId };
  const done = (r, name) => ({ clientId, status: r.alreadyIn ? "already" : "saved", name });

  const action = item.action || {};
  if (action.kind === "scan") {
    const raw = String(action.token || "").trim();
    if (!raw) return fail("invalid_token");
    const token = raw.includes("/c/") ? raw.split("/c/").pop().split(/[?#]/)[0] : raw;

    const member = await Member.findOne({ qrToken: token, churchId });
    if (member) {
      if (!member.active) return fail("inactive_member");
      return done(await recordCheckIn(service, member.name, "qr", { memberId: member.id }, extra), member.name);
    }
    const child = await Child.findOne({ qrToken: token, churchId });
    if (child) {
      if (!child.active) return fail("inactive_member");
      return done(await recordCheckIn(service, child.name, "qr", { childId: child.id }, extra), child.name);
    }
    return fail("invalid_token");
  }

  if (action.kind === "manual") {
    if (action.memberId) {
      const member = await Member.findById(String(action.memberId)).catch(() => null);
      if (!member || String(member.churchId) !== String(churchId)) return fail("invalid_token");
      return done(await recordCheckIn(service, member.name, "manual", { memberId: member.id }, extra), member.name);
    }
    if (action.childId) {
      const child = await Child.findById(String(action.childId)).catch(() => null);
      if (!child || String(child.churchId) !== String(churchId)) return fail("invalid_token");
      return done(await recordCheckIn(service, child.name, "manual", { childId: child.id }, extra), child.name);
    }
    return fail("invalid_token");
  }

  if (action.kind === "visitor") {
    const name = String(action.name || "").trim().slice(0, 120);
    if (!name) return fail("invalid_request");
    const phone = String(action.phone || "").trim().slice(0, 40);
    // A queued walk-in with bad optional details still gets checked in; the
    // bad details are simply dropped rather than losing the attendance.
    const [details, detailErrors] = readWalkInDetails(action);
    const r = await checkInVisitor(
      service.id,
      name,
      phone,
      churchId,
      checkedInBy,
      { clientId, checkedInAt: when.at },
      detailErrors.length ? readWalkInDetails({ email: "", notes: action.notes })[0] : details
    );
    return done(r, name);
  }

  return fail("invalid_request");
}

// --- Venue self-check-in for a first-time visitor (not yet a member) -----
//
// A visitor scanning the posted QR code has no phone number on file to
// verify against — that's the whole point, they're not registered yet.
// Same on-site geofence requirement as the member flow (checked BEFORE
// touching anything else, same as everywhere else in this file), but no
// identity check beyond that: they simply state their name (required) and
// phone (optional, so an usher can follow up if they're interested in
// joining) themselves. `checkedInByUserId`/`checkedInByName` are correctly
// left unset here — this is a self-service path, not an usher acting on
// someone's behalf.
async function checkInVisitorAtVenue(churchId, name, phone, lat, lng, accuracy) {
  const church = await Church.findById(churchId).catch(() => null);
  if (!church || !Number.isFinite(church.latitude) || !Number.isFinite(church.longitude)) {
    return { ok: false, reason: "not_configured" };
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, reason: "invalid_location" };
  }
  const offSite = checkOnSite(church, lat, lng, accuracy);
  if (offSite) return offSite;

  const service = await getActiveService(church.id);
  if (!service) return { ok: false, reason: "no_active_service" };

  const trimmedName = String(name || "").trim();
  if (!trimmedName) return { ok: false, reason: "invalid_request" };
  const trimmedPhone = phone ? String(phone).trim() : null;

  await Attendance.create({
    serviceId: service.id,
    churchId: church.id,
    visitorName: trimmedName,
    visitorPhone: trimmedPhone,
    method: "visitor",
    location: Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : undefined,
  });

  return { ok: true, alreadyIn: false, memberName: trimmedName, serviceId: service.id, serviceName: service.name };
}

// --- Venue self-check-in (the posted QR code members scan on-site) -------
//
// A member here has no account/login, so their phone number IS how they
// identify themselves — there's no separate "search for your name first"
// step, both because it's one less thing to type on a phone at the door,
// and because it means the page never shows a stranger a list of member
// names to browse. Two things stand in for a login:
//   1. Their phone's GPS must place them within their OWN CHURCH's
//      configured radius of that church's coordinates (set by that
//      church's admin on the Settings page, not a global env var — each
//      church has its own) — checked before ever touching phone/member
//      data, so a bad phone number can't be used to probe whether it's
//      registered at all without also being on-site.
//   2. Their phone number must match a member already on file *at this
//      specific church* — churchId (resolved server-side from the /venue/
//      <slug> link's slug, never client-asserted) scopes the lookup so the
//      same phone number can never resolve to a member of a different
//      church.
// Passing both mints a short-lived venue token (see middleware/auth.js —
// signed with a DIFFERENT key derived from JWT_SECRET, so it can never be
// used to authenticate as an admin/usher even if someone tried it against
// an admin-only route) scoped to exactly that member. Every subsequent
// action in this venue session — checking the member in, checking in one of
// their children — requires that token and is restricted to that one
// member and that member's own registered children.
async function verifyVenueMember(churchId, phone, lat, lng, accuracy) {
  const church = await Church.findById(churchId).catch(() => null);
  if (!church || !Number.isFinite(church.latitude) || !Number.isFinite(church.longitude)) {
    return { ok: false, reason: "not_configured" };
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, reason: "invalid_location" };
  }
  const offSite = checkOnSite(church, lat, lng, accuracy);
  if (offSite) return offSite;

  const service = await getActiveService(church.id);
  if (!service) return { ok: false, reason: "no_active_service" };

  const member = await findMemberByPhoneInChurch(church.id, phone);
  if (!member) return { ok: false, reason: "not_found" };

  const children = await Child.find({ parentMemberId: member.id, churchId: church.id, active: true }).sort({
    name: 1,
  });

  return {
    ok: true,
    venueToken: signVenueToken(member.id),
    member: { id: member.id, name: member.name },
    children: children.map((c) => ({ id: c.id, name: c.name })),
  };
}

function resolveVenueMemberId(venueToken) {
  try {
    return verifyVenueToken(venueToken);
  } catch {
    return null;
  }
}

async function checkInSelfAtVenue(venueToken, lat, lng) {
  const memberId = resolveVenueMemberId(venueToken);
  if (!memberId) return { ok: false, reason: "session_expired" };

  const member = await Member.findById(memberId).catch(() => null);
  if (!member || !member.active) return { ok: false, reason: "invalid_member" };

  const service = await getActiveService(member.churchId);
  if (!service) return { ok: false, reason: "no_active_service" };

  const location = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : undefined;
  return recordCheckIn(service, member.name, "venue", { memberId: member.id }, location && { location });
}

// Only checks in a child whose parentMemberId matches the member the venue
// token was issued to — this is the enforcement point for "a parent can
// check in their children, not anyone else's" (and, transitively, never a
// child from a different church, since a child's parentMemberId can only
// ever point to a member of its own church).
async function checkInChildAtVenue(venueToken, childId, lat, lng) {
  const memberId = resolveVenueMemberId(venueToken);
  if (!memberId) return { ok: false, reason: "session_expired" };

  const child = await Child.findById(childId).catch(() => null);
  if (!child) return { ok: false, reason: "invalid_member" };
  if (String(child.parentMemberId) !== String(memberId)) return { ok: false, reason: "not_your_child" };
  if (!child.active) return { ok: false, reason: "inactive_member" };

  const service = await getActiveService(child.churchId);
  if (!service) return { ok: false, reason: "no_active_service" };

  const location = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : undefined;
  return recordCheckIn(service, child.name, "venue", { childId: child.id }, location && { location });
}

module.exports = {
  checkInByToken,
  checkInPersonManually,
  checkInVisitor,
  readWalkInDetails,
  syncQueuedCheckIn,
  checkInVisitorAtVenue,
  verifyVenueMember,
  checkInSelfAtVenue,
  checkInChildAtVenue,
  checkOnSite,
  getActiveService,
  // Exported for reuse by the members-import route, which dedupes an
  // uploaded CSV/Excel roster against existing members by the same
  // tolerant last-8-digit phone comparison used everywhere else.
  phonesMatch,
};
