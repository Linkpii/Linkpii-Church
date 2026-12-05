const mongoose = require("mongoose");

// One row per (anonymous visitor, calendar day) — NOT one row per page
// view — so the collection grows with distinct daily visitors, not with
// every click. `visitorId` is a random id the visitor's own browser
// generates and keeps in localStorage (see the frontend's VisitTracker):
// it identifies "the same browser" across visits and nothing else. No IP
// address, user agent, name, or account is ever stored here, which is also
// why this isn't tied to any church or user.
//
// `day` is a UTC "YYYY-MM-DD" string (Ghana is UTC+0, so UTC days are
// Ghana days) — a plain string keeps range queries and grouping trivial.
const siteVisitSchema = new mongoose.Schema({
  day: { type: String, required: true },
  visitorId: { type: String, required: true },
  // Pages this browser loaded on this day.
  views: { type: Number, default: 0 },
  // True once this browser loaded the public landing page ("/") on this
  // day — the closest thing this app has to "someone found us from
  // outside," as opposed to a church's own staff opening their dashboard.
  sawLanding: { type: Boolean, default: false },
});

siteVisitSchema.index({ day: 1, visitorId: 1 }, { unique: true });

module.exports = mongoose.model("SiteVisit", siteVisitSchema);
