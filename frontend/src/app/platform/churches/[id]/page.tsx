"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { formatMoney, telHref, whatsappHref } from "@/lib/utils";
import { exactTime, SEEN_DOT, seenTone, timeAgo } from "@/lib/timeAgo";

type Method = "card" | "mobile_money" | "manual" | null;

type MonthPayment = {
  id: string;
  amount: number;
  method: Method;
  paidAt: string;
  periodEnd: string | null;
  note: string | null;
};

type Month = {
  key: string;
  label: string;
  current: boolean;
  status: "paid" | "covered" | "trial" | "unpaid";
  payments: MonthPayment[];
  total: number;
  coveredUntil: string | null;
  coveredBy: string | null;
  trialEndsAt: string | null;
};

type Payment = {
  id: string;
  amount: number;
  status: "pending" | "paid" | "failed";
  method: Method;
  paidAt: string | null;
  periodEnd: string | null;
  note: string | null;
  createdAt: string;
};

type Detail = {
  church: {
    id: string;
    name: string;
    slug: string;
    phone: string | null;
    active: boolean;
    createdAt: string;
    adminName: string | null;
    adminUsername: string | null;
    adminEmail: string | null;
    paymentStatus: "paid" | "unpaid";
    paymentNote: string | null;
    paidUntil: string | null;
    paymentLapsedOn: string | null;
    lastSeenAt: string | null;
    lastSeenBy: { name: string; role: "admin" | "usher" } | null;
    lastCheckInAt: string | null;
    monthlyPrice: number;
    peopleCount: number;
  };
  standing: "paid" | "trial" | "owing";
  trialEndsAt: string;
  pricing: { amount: number; memberCount: number; tier: { min: number; max: number | null; amount: number } };
  people: { adults: number; adultsActive: number; children: number; childrenActive: number };
  subscription: { lastPaymentMethod: Method; autoRenews: boolean } | null;
  stats: { monthsPaid: number; monthsCovered: number; monthsUnpaid: number; totalCollected: number; paymentsCount: number };
  months: Month[];
  payments: Payment[];
};

const METHOD_LABEL: Record<NonNullable<Method>, string> = {
  card: "Card",
  mobile_money: "Mobile money",
  manual: "Recorded by Linkpii",
};

// The coloured left edge is set inline: a Tailwind border-l-* colour class
// loses to the all-sides border colour depending on stylesheet order.
const MONTH_STYLE: Record<Month["status"], { label: string; badge: string; bar: string }> = {
  paid: { label: "Paid", badge: "badge-success", bar: "var(--success)" },
  covered: { label: "Covered", badge: "badge-success", bar: "color-mix(in srgb, var(--success) 45%, var(--surface))" },
  trial: { label: "Free trial", badge: "badge-muted", bar: "var(--muted)" },
  unpaid: { label: "Not paid", badge: "bg-danger-soft text-danger", bar: "var(--danger)" },
};

// Same look as the shared StatTile, but the number steps down on phones so
// "GH₵400.00" and long dates fit inside a half-width tile.
function StatTile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="card p-4 sm:p-5 min-w-0">
      <p className="text-sm text-muted">{label}</p>
      <p className="text-xl sm:text-3xl font-semibold text-foreground mt-1 break-words">{value}</p>
      {hint && <p className="text-xs text-muted mt-1">{hint}</p>}
    </div>
  );
}

function day(value: string | Date) {
  return new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function tierText(t: { min: number; max: number | null }) {
  return t.max === null ? `${t.min}+ members` : `${t.min}–${t.max} members`;
}

// A cell that starts with = + - @ would be run as a formula when the file is
// opened in Excel, so notes typed by anyone are neutralised on export.
function csvCell(value: string | number | null | undefined) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function exportCsv(detail: Detail) {
  const rows = [
    ["Date", "Amount (GHS)", "Status", "Method", "Covers until", "Note"],
    ...detail.payments.map((p) => [
      day(p.paidAt || p.createdAt),
      p.amount.toFixed(2),
      p.status === "paid" ? "Paid" : p.status === "pending" ? "Started, not completed" : "Failed",
      p.method ? METHOD_LABEL[p.method] : "",
      p.periodEnd ? day(p.periodEnd) : "",
      p.note || "",
    ]),
  ];
  const csv = rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${detail.church.slug}-payments.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function ChurchDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [status, setStatus] = useState<"paid" | "unpaid">("paid");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      setDetail(await api.get<Detail>(`/api/platform/churches/${id}`));
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? "We couldn't find that church."
          : "Couldn't load this church — check your connection and try again."
      );
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function savePayment() {
    if (!detail) return;
    setSaving(true);
    setSaveError(null);
    try {
      await api.patch(`/api/platform/churches/${detail.church.id}/payment`, {
        paymentStatus: status,
        paymentNote: note.trim() || null,
      });
      setEditing(false);
      setNote("");
      await load();
    } catch {
      setSaveError("Couldn't save — please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (error) {
    return (
      <div className="flex flex-col gap-4">
        <Link href="/platform" className="text-sm text-primary hover:underline">
          ← All churches
        </Link>
        <div className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{error}</div>
      </div>
    );
  }
  if (!detail) return <p className="text-sm text-muted">Loading…</p>;

  const { church, standing, stats, months, payments, people, pricing } = detail;
  const visibleMonths = showAll ? months : months.slice(0, 12);
  const adminFirst = church.adminName ? church.adminName.split(" ")[0] : "";

  const standingBadge =
    standing === "paid"
      ? { label: "Paid", cls: "badge-success" }
      : standing === "trial"
        ? { label: "Free trial", cls: "badge-muted" }
        : { label: "Owing", cls: "bg-danger-soft text-danger" };

  const reminder =
    `Hello${adminFirst ? ` ${adminFirst}` : ""}, this is a friendly reminder from Linkpii Church Management. ` +
    (church.paymentLapsedOn
      ? `${church.name}'s subscription ran out on ${day(church.paymentLapsedOn)}. `
      : `${church.name}'s free trial has ended. `) +
    `Your church is on the ${tierText(pricing.tier)} plan: ${formatMoney(pricing.amount)} per month. ` +
    `You can pay in a minute from the Billing page after signing in at linkpiichurch.com (mobile money or card). ` +
    `Thank you, and God bless your church!`;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/platform" className="text-sm text-primary hover:underline w-fit">
        ← All churches
      </Link>

      {/* Header */}
      <div className="card p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-semibold text-foreground">{church.name}</h1>
              <span className={`badge ${standingBadge.cls}`}>{standingBadge.label}</span>
              {!church.active && <span className="badge badge-muted">Inactive</span>}
            </div>
            <p className="text-sm text-muted mt-1">
              <Link href={`/venue/${church.slug}`} target="_blank" className="hover:underline">
                /venue/{church.slug}
              </Link>
              {" · registered "}
              {day(church.createdAt)}
            </p>
            <p className="text-sm text-muted mt-1">
              {church.adminName ? `Admin: ${church.adminName}` : "No admin on record"}
              {church.adminUsername && ` (${church.adminUsername})`}
              {church.adminEmail && ` · ${church.adminEmail}`}
              {church.phone && ` · ${church.phone}`}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {church.phone && (
              <>
                <a href={telHref(church.phone)} className="btn btn-secondary !px-3 !py-1.5 text-xs">
                  📞 Call
                </a>
                <a
                  href={whatsappHref(church.phone, `Hi ${church.name}, `)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary !px-3 !py-1.5 text-xs"
                >
                  💬 WhatsApp
                </a>
              </>
            )}
            <button onClick={() => exportCsv(detail)} className="btn btn-secondary !px-3 !py-1.5 text-xs">
              ⬇ Export payments
            </button>
          </div>
        </div>

        {standing === "owing" && (
          <div className="mt-4 rounded-lg bg-danger-soft px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-sm text-danger font-medium">
              {church.paymentLapsedOn
                ? `Payment ran out on ${day(church.paymentLapsedOn)}`
                : "Free trial ended — no payment yet"}
              {" · owes "}
              {formatMoney(pricing.amount)}
            </p>
            {church.phone && (
              <a
                href={whatsappHref(church.phone, reminder)}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary !px-3 !py-1.5 text-xs whitespace-nowrap w-fit"
              >
                💬 Send payment reminder
              </a>
            )}
          </div>
        )}
        {standing === "trial" && (
          <p className="mt-4 text-sm text-muted bg-background rounded-lg px-4 py-3">
            On the free trial until {day(detail.trialEndsAt)}.
          </p>
        )}
      </div>

      {/* Activity */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="card p-4 sm:p-5">
          <p className="text-sm text-muted">Last seen</p>
          <p className="text-xl sm:text-2xl font-semibold text-foreground mt-1 flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${SEEN_DOT[seenTone(church.lastSeenAt)]}`} />
            {church.lastSeenAt ? timeAgo(church.lastSeenAt) : "Not seen yet"}
          </p>
          <p className="text-xs text-muted mt-1">
            {church.lastSeenAt
              ? `${church.lastSeenBy ? `${church.lastSeenBy.name} (${church.lastSeenBy.role}) · ` : ""}${exactTime(church.lastSeenAt)}`
              : "No one from this church has opened the app since activity tracking began."}
          </p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="text-sm text-muted">Last check-in recorded</p>
          <p className="text-xl sm:text-2xl font-semibold text-foreground mt-1">
            {church.lastCheckInAt ? timeAgo(church.lastCheckInAt) : "None yet"}
          </p>
          <p className="text-xs text-muted mt-1">
            {church.lastCheckInAt
              ? exactTime(church.lastCheckInAt)
              : "No attendance has been recorded for this church."}
          </p>
        </div>
      </div>

      {/* Headline numbers */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile
          label={standing === "paid" ? "Access until" : standing === "trial" ? "Trial ends" : "Access ended"}
          value={
            standing === "paid" && church.paidUntil
              ? day(church.paidUntil)
              : standing === "trial"
                ? day(detail.trialEndsAt)
                : church.paymentLapsedOn
                  ? day(church.paymentLapsedOn)
                  : day(detail.trialEndsAt)
          }
          hint={standing === "owing" ? "Can't add or change records" : undefined}
        />
        <StatTile label="Monthly price" value={formatMoney(pricing.amount)} hint={`${tierText(pricing.tier)} plan`} />
        <StatTile
          label="Total collected"
          value={formatMoney(stats.totalCollected)}
          hint={`${stats.paymentsCount} payment${stats.paymentsCount === 1 ? "" : "s"}`}
        />
        <StatTile
          label="Months paid"
          value={stats.monthsPaid + stats.monthsCovered}
          hint={`of ${months.length} month${months.length === 1 ? "" : "s"}${stats.monthsUnpaid ? ` · ${stats.monthsUnpaid} not paid` : ""}`}
        />
      </div>

      {/* Month by month */}
      <div className="card p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
          <div>
            <h2 className="font-semibold text-foreground">Payment calendar</h2>
            <p className="text-sm text-muted mt-0.5">
              Every month since {day(church.createdAt)} — which months this church paid, and which it didn&apos;t.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs text-muted flex-wrap">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-success" /> Paid
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-success/50" /> Covered by an earlier payment
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-danger" /> Not paid
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
          {visibleMonths.map((m) => {
            const s = MONTH_STYLE[m.status];
            return (
              <div
                key={m.key}
                className="rounded-lg border border-border border-l-4 bg-surface p-4"
                style={{ borderLeftColor: s.bar }}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-foreground">
                    {m.label}
                    {m.current && <span className="ml-2 text-xs font-normal text-muted">this month</span>}
                  </p>
                  <span className={`badge ${s.badge}`}>{s.label}</span>
                </div>
                <div className="mt-2 text-xs text-muted flex flex-col gap-0.5">
                  {m.status === "paid" &&
                    m.payments.map((p) => (
                      <p key={p.id}>
                        <span className="text-foreground font-medium">{formatMoney(p.amount)}</span>
                        {" · "}
                        {day(p.paidAt)}
                        {p.method && ` · ${METHOD_LABEL[p.method]}`}
                      </p>
                    ))}
                  {m.status === "paid" && m.coveredUntil && <p>Covers until {day(m.coveredUntil)}</p>}
                  {m.status === "covered" && m.coveredUntil && (
                    <p>
                      Covered by the {m.coveredBy ? day(m.coveredBy) : "earlier"} payment, until {day(m.coveredUntil)}
                    </p>
                  )}
                  {m.status === "trial" && m.trialEndsAt && <p>Free trial until {day(m.trialEndsAt)}</p>}
                  {m.status === "unpaid" && (
                    <p>
                      No payment received
                      {m.trialEndsAt ? ` (free trial ended ${day(m.trialEndsAt)})` : ""}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {months.length > 12 && (
          <button onClick={() => setShowAll((v) => !v)} className="btn btn-secondary !px-3 !py-1.5 text-xs mt-4">
            {showAll ? "Show the last 12 months" : `Show all ${months.length} months`}
          </button>
        )}
      </div>

      {/* Update payment */}
      <div className="card p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h2 className="font-semibold text-foreground">Record a payment</h2>
            <p className="text-sm text-muted mt-0.5">
              For money received outside the app — cash, bank transfer, or mobile money paid to you directly. Marking
              a church paid gives it one month of access at {formatMoney(pricing.amount)} and adds it to the calendar.
            </p>
          </div>
          {!editing && (
            <button
              onClick={() => {
                setStatus(standing === "paid" ? "unpaid" : "paid");
                setEditing(true);
              }}
              className="btn btn-secondary !px-3 !py-1.5 text-xs"
            >
              Update payment
            </button>
          )}
        </div>
        {editing && (
          <div className="mt-3 flex flex-col gap-2 bg-background rounded-lg p-3">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStatus("paid")}
                className={`btn !px-3 !py-1.5 text-xs ${status === "paid" ? "btn-primary" : "btn-secondary"}`}
              >
                Mark paid (+1 month)
              </button>
              <button
                type="button"
                onClick={() => setStatus("unpaid")}
                className={`btn !px-3 !py-1.5 text-xs ${status === "unpaid" ? "btn-primary" : "btn-secondary"}`}
              >
                Mark unpaid
              </button>
            </div>
            <textarea
              className="input"
              rows={2}
              placeholder="Optional note — e.g. “Paid via MTN MoMo, covers Nov 2026”"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            {saveError && <p className="text-xs text-danger">{saveError}</p>}
            <div className="flex gap-2 justify-end">
              <button onClick={() => setEditing(false)} disabled={saving} className="btn btn-secondary !px-3 !py-1.5 text-xs">
                Cancel
              </button>
              <button onClick={savePayment} disabled={saving} className="btn btn-primary !px-3 !py-1.5 text-xs">
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Ledger */}
      <div className="card p-5 sm:p-6">
        <h2 className="font-semibold text-foreground">Payment history</h2>
        <p className="text-sm text-muted mt-0.5">Every payment and every attempt, newest first.</p>
        {payments.length === 0 ? (
          <p className="text-sm text-muted mt-4">No payments yet.</p>
        ) : (
          <div className="flex flex-col divide-y divide-border mt-3">
            {payments.map((p) => (
              <div key={p.id} className="py-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    {formatMoney(p.amount)}
                    {p.method && <span className="text-muted font-normal"> · {METHOD_LABEL[p.method]}</span>}
                  </p>
                  <p className="text-xs text-muted mt-0.5">
                    {day(p.paidAt || p.createdAt)}
                    {p.status === "paid" && p.periodEnd && ` · covers until ${day(p.periodEnd)}`}
                  </p>
                  {p.note && <p className="text-xs text-muted mt-0.5">{p.note}</p>}
                </div>
                <span
                  className={`badge shrink-0 ${
                    p.status === "paid" ? "badge-success" : p.status === "pending" ? "badge-muted" : "bg-danger-soft text-danger"
                  }`}
                >
                  {p.status === "paid" ? "Paid" : p.status === "pending" ? "Not completed" : "Failed"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Church size */}
      <p className="text-xs text-muted text-center">
        {people.adults} adult{people.adults === 1 ? "" : "s"} ({people.adultsActive} active) · {people.children}{" "}
        child{people.children === 1 ? "" : "ren"} ({people.childrenActive} active) · {pricing.memberCount} on the member
        list sets the price.
      </p>
    </div>
  );
}
