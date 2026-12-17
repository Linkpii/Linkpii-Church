const mongoose = require("mongoose");

// Money the church has taken out of what it collected as tithes, or out of one
// levy. A RECORD only — the app never holds or moves real money (tithes and
// levies are themselves records typed in by the church), so this is the
// ledger that lets a church see "collected, withdrawn, still available".
//
// A withdrawal is never edited or deleted. If one was a mistake it is
// REVERSED (status "reversed", with who/when/why), which gives the money back
// to the balance and leaves the whole history visible.
const withdrawalSchema = new mongoose.Schema({
  churchId: { type: mongoose.Schema.Types.ObjectId, ref: "Church", required: true, index: true },
  source: { type: String, enum: ["tithe", "levy"], required: true },
  // Set only when source is "levy".
  levyId: { type: mongoose.Schema.Types.ObjectId, ref: "Levy", default: null, index: true },
  // The levy's name when the withdrawal was made, so history stays readable
  // even if the levy is later renamed.
  levyName: { type: String, default: null },
  amount: { type: Number, required: true, min: 0.01 },
  date: { type: String, required: true },
  reason: { type: String, required: true, trim: true },
  // Who took the money / who it was paid to (optional free text).
  collectedBy: { type: String, default: null, trim: true },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  recordedByName: { type: String, default: null },
  status: { type: String, enum: ["active", "reversed"], default: "active" },
  reversedAt: { type: Date, default: null },
  reversedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  reversedByName: { type: String, default: null },
  reversalReason: { type: String, default: null },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Withdrawal", withdrawalSchema);
