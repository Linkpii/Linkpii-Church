const User = require("../models/User");

// Stamps User.lastSeenAt whenever a signed-in person uses the app, so the
// platform admin can see when each church was last active. Called from
// requireAuth on every authenticated request, so it must never slow a
// request down or fail one:
//   - fire-and-forget (nothing awaits it, errors are swallowed);
//   - at most one database write per person per 5 minutes per server
//     (a busy usher scanning 200 QR codes costs one write, not 200).
// The throttle map lives in memory, so after a restart the first request
// simply writes once more — harmless.
const THROTTLE_MS = 5 * 60 * 1000;
const lastWrite = new Map();

function touchLastSeen(userId) {
  if (!userId) return;
  const key = String(userId);
  const now = Date.now();
  const prev = lastWrite.get(key);
  if (prev && now - prev < THROTTLE_MS) return;
  lastWrite.set(key, now);
  if (lastWrite.size > 5000) {
    for (const [k, t] of lastWrite) if (now - t >= THROTTLE_MS) lastWrite.delete(k);
  }
  try {
    Promise.resolve(User.updateOne({ _id: key }, { $set: { lastSeenAt: new Date(now) } })).catch(() => {});
  } catch {
    /* never let activity tracking break a request */
  }
}

module.exports = { touchLastSeen };
