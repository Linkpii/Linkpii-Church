"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { formatDate, formatMoney, telHref, whatsappHref } from "@/lib/utils";
import { StatTile } from "@/components/charts/StatTile";
import { MagnitudeBarChart } from "@/components/charts/MagnitudeBarChart";
import { exactTime, SEEN_DOT, seenTone, timeAgo } from "@/lib/timeAgo";

type PaymentStatus = "paid" | "unpaid";

type VisitTotals = { visitors: number; pageViews: number; landingVisitors: number };
type VisitStats = {
  today: VisitTotals;
  last7: VisitTotals;
  last30: VisitTotals;
  allTime: VisitTotals;
  daily: { day: string; visitors: number; pageViews: number }[];
};

type Church = {
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  active: boolean;
  createdAt: string;
  memberCount: number;
  // Everyone on the church's books (adults + children, active or not) — what
  // the price tier is based on — and the monthly price that works out to.
  peopleCount: number;
  monthlyPrice: number;
  adminName: string | null;
  adminUsername: string | null;
  adminEmail: string | null;
  paymentStatus: PaymentStatus;
  paymentNote: string | null;
  paymentUpdatedAt: string | null;
  // The REAL access window — set whenever a payment (manual or Paystack)
  // currently covers today; null once it's lapsed. paymentStatus above is
  // just the admin's own label, so a church can show "Unpaid" here but
  // still have real access left (e.g. they paid via Paystack directly and
  // the admin never touched this page) — this is the field that actually
  // matters. Marking a church "Paid" grants exactly one calendar month of
  // this before it lapses and the church needs paying again.
  paidUntil: string | null;
  // Set when the church WAS paid but that month has since run out.
  paymentLapsedOn: string | null;
  // When anyone from the church last used the app (null = not since tracking
  // began) and who; plus the last attendance recorded, whoever recorded it.
  lastSeenAt: string | null;
  lastSeenBy: { name: string; role: "admin" | "usher" } | null;
  lastCheckInAt: string | null;
};

type SortMode = "newest" | "recent" | "quiet";

function visitChartData(daily: VisitStats["daily"], dayOnly: boolean) {
  return daily.map((d) => ({
    label: new Date(`${d.day}T00:00:00Z`).toLocaleDateString("en-GB", {
      day: "numeric",
      ...(dayOnly ? {} : { month: "short" }),
      timeZone: "UTC",
    }),
    value: d.visitors,
  }));
}

function visitRangeLabel(daily: VisitStats["daily"]) {
  const fmt = (day: string) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `${fmt(daily[0].day)} to ${fmt(daily[daily.length - 1].day)}`;
}

// Every registered church on the platform — who's signed up, whether
// they've paid (a manual status the platform admin sets themselves; see
// Church.js — there's no payment gateway wired into Linkpii Church Management yet), and
// how many active members they have. This is the ONE dashboard that spans
// every church at once; everything else in the app is deliberately scoped
// to a single church.
export default function PlatformDashboard() {
  const [churches, setChurches] = useState<Church[] | null>(null);
  const [query, setQuery] = useState("");
  const [paymentFilter, setPaymentFilter] = useState<"all" | PaymentStatus>("all");
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [visits, setVisits] = useState<VisitStats | null>(null);
  const [visitsError, setVisitsError] = useState(false);

  async function load() {
    try {
      const res = await api.get<{ churches: Church[] }>("/api/platform/churches");
      setChurches(res.churches);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Couldn't load churches — try refreshing.");
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Loaded on its own so a problem with the visitor counter can never hide
  // the churches list below it.
  useEffect(() => {
    api
      .get<VisitStats>("/api/platform/visits")
      .then(setVisits)
      .catch(() => setVisitsError(true));
  }, []);

  const filtered = useMemo(() => {
    if (!churches) return null;
    const q = query.trim().toLowerCase();
    const matching = churches.filter((c) => {
      if (paymentFilter !== "all" && c.paymentStatus !== paymentFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        (c.adminName || "").toLowerCase().includes(q) ||
        (c.adminUsername || "").toLowerCase().includes(q) ||
        (c.adminEmail || "").toLowerCase().includes(q)
      );
    });
    if (sortMode === "newest") return matching;
    // "recent": most recently seen first, never-seen last.
    // "quiet": the opposite — churches nobody has used longest come first,
    // and churches never seen at the very top, since those need a nudge.
    const seen = (c: Church) => (c.lastSeenAt ? new Date(c.lastSeenAt).getTime() : null);
    return [...matching].sort((a, b) => {
      const x = seen(a);
      const y = seen(b);
      if (x === y) return 0;
      if (sortMode === "recent") return x === null ? 1 : y === null ? -1 : y - x;
      return x === null ? -1 : y === null ? 1 : x - y;
    });
  }, [churches, query, paymentFilter, sortMode]);

  const stats = useMemo(() => {
    if (!churches) return null;
    const paid = churches.filter((c) => c.paymentStatus === "paid").length;
    return {
      totalChurches: churches.length,
      paid,
      unpaid: churches.length - paid,
      totalMembers: churches.reduce((sum, c) => sum + c.memberCount, 0),
    };
  }, [churches]);

  async function savePayment(church: Church, paymentStatus: PaymentStatus, paymentNote: string) {
    setSavingId(church.id);
    try {
      const res = await api.patch<{ church: Church }>(`/api/platform/churches/${church.id}/payment`, {
        paymentStatus,
        paymentNote,
      });
      setChurches((prev) => (prev ? prev.map((c) => (c.id === church.id ? res.church : c)) : prev));
      setEditingId(null);
    } catch {
      // Keep the row open on failure so the admin can see their edits and retry.
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">All churches</h1>
        <p className="text-muted text-sm mt-1">Every church registered on Linkpii Church Management, and whether they&apos;ve paid.</p>
      </div>

      {loadError && <div className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{loadError}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatTile label="Total churches" value={stats?.totalChurches ?? "…"} />
        <StatTile label="Paid" value={stats?.paid ?? "…"} />
        <StatTile label="Unpaid" value={stats?.unpaid ?? "…"} />
        <StatTile label="Members, all churches" value={stats?.totalMembers ?? "…"} />
      </div>

      <div className="flex flex-col gap-4">
        <div>
          <h2 className="font-semibold text-foreground">Site visitors</h2>
          <p className="text-muted text-sm mt-0.5">
            Different browsers that opened the site — each person counts once per period, however many pages they
            view. Church staff using their dashboards are included, and counting started the day this was added.
          </p>
        </div>
        {visitsError && (
          <div className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">
            Couldn&apos;t load visitor numbers — try refreshing.
          </div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <StatTile
            label="Visitors today"
            value={visits?.today.visitors ?? "…"}
            hint={visits ? `${visits.today.pageViews} page views` : undefined}
          />
          <StatTile
            label="Last 7 days"
            value={visits?.last7.visitors ?? "…"}
            hint={visits ? `${visits.last7.pageViews} page views` : undefined}
          />
          <StatTile
            label="Last 30 days"
            value={visits?.last30.visitors ?? "…"}
            hint={visits ? `${visits.last30.landingVisitors} opened the home page` : undefined}
          />
          <StatTile
            label="All time"
            value={visits?.allTime.visitors ?? "…"}
            hint={visits ? `${visits.allTime.pageViews} page views` : undefined}
          />
        </div>
        {visits && (
          <div className="card p-6">
            <h3 className="text-sm font-medium text-foreground mb-2">Visitors per day, last 14 days</h3>
            {/* 14 "21 Nov" labels don't fit across a phone, so narrow screens get
                just the day number (the month is in the heading's range) */}
            <div className="hidden sm:block">
              <MagnitudeBarChart height={220} data={visitChartData(visits.daily, false)} />
            </div>
            <div className="sm:hidden">
              <MagnitudeBarChart height={220} data={visitChartData(visits.daily, true)} />
              <p className="text-xs text-muted mt-1">
                {visitRangeLabel(visits.daily)} — numbers under the bars are the day of the month.
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="card p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <h2 className="font-semibold text-foreground">Churches</h2>
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              className="input w-full sm:w-auto"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as "all" | PaymentStatus)}
            >
              <option value="all">All payment statuses</option>
              <option value="paid">Paid only</option>
              <option value="unpaid">Unpaid only</option>
            </select>
            <select
              className="input w-full sm:w-auto"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              aria-label="Sort churches"
            >
              <option value="newest">Newest first</option>
              <option value="recent">Last seen: most recent</option>
              <option value="quiet">Last seen: quietest first</option>
            </select>
            <input
              className="input w-full sm:max-w-[220px]"
              placeholder="Search name, slug, admin, email…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        {!churches && !loadError && <p className="text-sm text-muted px-2 py-3">Loading…</p>}
        {churches && filtered && filtered.length === 0 && (
          <p className="text-sm text-muted px-2 py-3">No churches match.</p>
        )}

        <div className="flex flex-col divide-y divide-border -mx-2">
          {filtered?.map((church) => (
            <ChurchRow
              key={church.id}
              church={church}
              editing={editingId === church.id}
              saving={savingId === church.id}
              onEdit={() => setEditingId(church.id)}
              onCancel={() => setEditingId(null)}
              onSave={(status, note) => savePayment(church, status, note)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function ChurchRow({
  church,
  editing,
  saving,
  onEdit,
  onCancel,
  onSave,
}: {
  church: Church;
  editing: boolean;
  saving: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (status: PaymentStatus, note: string) => void;
}) {
  const [status, setStatus] = useState<PaymentStatus>(church.paymentStatus);
  const [note, setNote] = useState(church.paymentNote || "");

  // Reset the draft fields whenever this row's edit panel is (re)opened,
  // so a previous edit's leftover draft never bleeds into the next one.
  useEffect(() => {
    if (editing) {
      setStatus(church.paymentStatus);
      setNote(church.paymentNote || "");
    }
  }, [editing, church.paymentStatus, church.paymentNote]);

  return (
    <div className="px-2 py-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Link
              href={`/platform/churches/${church.id}`}
              className="text-sm font-medium text-foreground truncate hover:underline hover:text-primary"
            >
              {church.name}
            </Link>
            <span className={`badge ${church.paymentStatus === "paid" ? "badge-success" : "badge-warning"}`}>
              {church.paymentStatus === "paid" ? "Paid" : "Unpaid"}
            </span>
            {!church.active && <span className="badge badge-muted">Inactive</span>}
          </div>
          <p className="text-xs text-muted mt-0.5">
            <Link href={`/venue/${church.slug}`} target="_blank" className="hover:underline">
              /venue/{church.slug}
            </Link>
            {church.adminName && (
              <>
                {" · admin "}
                {church.adminName}
                {church.adminUsername && ` (${church.adminUsername})`}
              </>
            )}
            {church.adminEmail && (
              <>
                {" · "}
                {church.adminEmail}
              </>
            )}
            {" · registered "}
            {formatDate(church.createdAt)}
            {church.phone && (
              <>
                {" · "}
                {church.phone}
              </>
            )}
          </p>
          <p className="text-xs text-muted mt-0.5">
            Price: {formatMoney(church.monthlyPrice)} / month · {church.peopleCount} on the member list (adults + children)
          </p>
          <p
            className="text-xs text-muted mt-0.5 flex items-center gap-1.5"
            title={church.lastSeenAt ? exactTime(church.lastSeenAt) : undefined}
          >
            <span className={`h-2 w-2 rounded-full shrink-0 ${SEEN_DOT[seenTone(church.lastSeenAt)]}`} />
            {church.lastSeenAt ? (
              <span>
                Last seen {timeAgo(church.lastSeenAt)}
                {church.lastSeenBy && ` · ${church.lastSeenBy.name} (${church.lastSeenBy.role})`}
              </span>
            ) : (
              <span>
                Not seen since tracking began
                {church.lastCheckInAt && ` · last check-in ${timeAgo(church.lastCheckInAt)}`}
              </span>
            )}
          </p>
          {church.paymentLapsedOn && !editing && (
            <p className="text-xs text-warning mt-0.5">
              Payment ran out on {formatDate(church.paymentLapsedOn)} — owes {formatMoney(church.monthlyPrice)}
            </p>
          )}
          {church.paidUntil && !editing && (
            <p className="text-xs text-success mt-0.5">Access until {formatDate(church.paidUntil)}</p>
          )}
          {church.paymentNote && !editing && <p className="text-xs text-muted mt-0.5">Note: {church.paymentNote}</p>}
        </div>
        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto sm:shrink-0">
          {church.phone && !editing && (
            <>
              <a
                href={telHref(church.phone)}
                className="btn btn-secondary !px-2.5 !py-1.5 text-xs whitespace-nowrap"
                title={`Call ${church.name}`}
              >
                📞 Call
              </a>
              <a
                href={whatsappHref(church.phone, `Hi ${church.name}, `)}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary !px-2.5 !py-1.5 text-xs whitespace-nowrap"
                title={`WhatsApp ${church.name}`}
              >
                💬 WhatsApp
              </a>
            </>
          )}
          <p className="text-sm text-foreground font-medium whitespace-nowrap">
            {church.memberCount} <span className="text-xs text-muted font-normal">members</span>
          </p>
          {!editing && (
            <Link
              href={`/platform/churches/${church.id}`}
              className="btn btn-secondary !px-2.5 !py-1.5 text-xs whitespace-nowrap"
            >
              View details
            </Link>
          )}
          {!editing && (
            <button onClick={onEdit} className="btn btn-secondary !px-2.5 !py-1.5 text-xs whitespace-nowrap">
              Update payment
            </button>
          )}
        </div>
      </div>

      {editing && (
        <div className="mt-3 flex flex-col gap-2 bg-background rounded-lg p-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setStatus("paid")}
              className={`btn !px-3 !py-1.5 text-xs ${status === "paid" ? "btn-primary" : "btn-secondary"}`}
            >
              Paid
            </button>
            <button
              type="button"
              onClick={() => setStatus("unpaid")}
              className={`btn !px-3 !py-1.5 text-xs ${status === "unpaid" ? "btn-primary" : "btn-secondary"}`}
            >
              Unpaid
            </button>
          </div>
          <textarea
            className="input"
            rows={2}
            placeholder="Optional note — e.g. “Paid via MTN MoMo, covers Oct–Dec 2026”"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex gap-2 justify-end">
            <button onClick={onCancel} disabled={saving} className="btn btn-secondary !px-3 !py-1.5 text-xs">
              Cancel
            </button>
            <button
              onClick={() => onSave(status, note)}
              disabled={saving}
              className="btn btn-primary !px-3 !py-1.5 text-xs"
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
