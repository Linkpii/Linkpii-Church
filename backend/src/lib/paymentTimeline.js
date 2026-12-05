// Month-by-month payment record for one church, for the platform admin's
// church detail page. Pure functions (no database) so every rule is unit
// tested. All month boundaries are UTC.
//
// One entry per calendar month from the church's registration month to the
// current month:
//   "paid"     — a payment was received during that month
//   "covered"  — nothing received that month, but an earlier payment's period
//                still covers the end of the month (or today, for this month)
//   "trial"    — registration month, no payment yet, free trial still running
//   "unpaid"   — none of the above: the church owes for that month
// A payment that is still "pending" or "failed" never counts as paid.

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function monthStart(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function nextMonthStart(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
}

function monthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function publicPayment(inv) {
  return {
    id: String(inv.id || inv._id),
    amount: inv.amount,
    method: inv.method || null,
    paidAt: inv.paidAt,
    periodStart: inv.periodStart || null,
    periodEnd: inv.periodEnd || null,
    note: inv.note || null,
  };
}

function buildTimeline({ createdAt, invoices, trialDays = 7, now = new Date() }) {
  const registered = new Date(createdAt);
  const trialEndsAt = new Date(registered.getTime() + trialDays * 24 * 60 * 60 * 1000);
  const paid = (invoices || [])
    .filter((i) => i.status === "paid" && i.paidAt)
    .map((i) => ({ ...publicPayment(i), paidAt: new Date(i.paidAt) }));

  const firstMonth = monthStart(registered);
  const months = [];
  for (let m = firstMonth; m <= now; m = nextMonthStart(m)) {
    const start = m;
    const end = nextMonthStart(m);
    const isCurrent = now >= start && now < end;
    // The instant that has to be covered for the month to count as covered:
    // today for the current month, the last moment of the month otherwise.
    const checkAt = isCurrent ? now : new Date(end.getTime() - 1);

    const received = paid.filter((p) => p.paidAt >= start && p.paidAt < end);
    let status;
    let coveredUntil = null;
    let coveredBy = null;

    if (received.length > 0) {
      status = "paid";
      coveredUntil = received.reduce(
        (latest, p) => (p.periodEnd && (!latest || new Date(p.periodEnd) > latest) ? new Date(p.periodEnd) : latest),
        null
      );
    } else {
      const cover = paid
        .filter((p) => p.paidAt < start && p.periodEnd && new Date(p.periodEnd) > checkAt)
        .sort((a, b) => b.paidAt - a.paidAt)[0];
      if (cover) {
        status = "covered";
        coveredUntil = new Date(cover.periodEnd);
        coveredBy = cover.paidAt;
      } else if (start.getTime() === firstMonth.getTime() && now < trialEndsAt) {
        status = "trial";
      } else {
        status = "unpaid";
      }
    }

    months.push({
      key: monthKey(start),
      label: `${MONTH_NAMES[start.getUTCMonth()]} ${start.getUTCFullYear()}`,
      year: start.getUTCFullYear(),
      month: start.getUTCMonth() + 1,
      current: isCurrent,
      status,
      payments: received.sort((a, b) => a.paidAt - b.paidAt),
      total: received.reduce((sum, p) => sum + p.amount, 0),
      coveredUntil,
      coveredBy,
      trialEndsAt: status === "trial" || (status === "unpaid" && start.getTime() === firstMonth.getTime())
        ? trialEndsAt
        : null,
    });
  }

  // Newest first — the month people care about is the one on top.
  months.reverse();

  const count = (s) => months.filter((m) => m.status === s).length;
  const latestPayment = paid.slice().sort((a, b) => b.paidAt - a.paidAt)[0] || null;
  return {
    months,
    summary: {
      monthsPaid: count("paid"),
      monthsCovered: count("covered"),
      monthsUnpaid: count("unpaid"),
      totalCollected: paid.reduce((sum, p) => sum + p.amount, 0),
      paymentsCount: paid.length,
      lastPayment: latestPayment,
      trialEndsAt,
    },
  };
}

module.exports = { buildTimeline, monthKey, MONTH_NAMES };
