"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { formatDate, formatMoney, todayIso } from "@/lib/utils";

type Balance = { collected: number; withdrawn: number; available: number };

type Withdrawal = {
  id: string;
  amount: number;
  date: string;
  reason: string;
  collectedBy: string | null;
  recordedByName: string | null;
  status: "active" | "reversed";
  reversedAt: string | null;
  reversedByName: string | null;
  reversalReason: string | null;
};

// Where a church records money it has taken out of its tithes, or out of one
// levy: how much was collected, how much has been withdrawn, what is left, and
// the full history. Admin only (renders nothing for an usher). A withdrawal can
// never exceed what is available; a mistake is reversed, never deleted.
export default function WithdrawalsPanel({
  source,
  levyId,
  poolName,
  refreshKey,
}: {
  source: "tithe" | "levy";
  levyId?: string;
  // "tithes" or the levy's name, used in wording.
  poolName: string;
  // Change this (e.g. the collected total) to make the panel reload.
  refreshKey?: string | number;
}) {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const [balance, setBalance] = useState<Balance | null>(null);
  const [items, setItems] = useState<Withdrawal[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [open, setOpen] = useState(false);
  const [review, setReview] = useState(false);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayIso());
  const [reason, setReason] = useState("");
  const [collectedBy, setCollectedBy] = useState("");

  const [reversingId, setReversingId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");

  const query = source === "levy" ? `source=levy&levyId=${levyId}` : "source=tithe";

  const load = useCallback(async () => {
    const res = await api.get<{ balance: Balance; withdrawals: Withdrawal[] }>(`/api/withdrawals?${query}`);
    setBalance(res.balance);
    setItems(res.withdrawals);
  }, [query]);

  useEffect(() => {
    if (!isAdmin) return;
    load().catch(() => setError("Couldn't load the withdrawals — try again."));
  }, [isAdmin, load, refreshKey]);

  if (!isAdmin) return null;

  const cents = Math.round(Number(amount) * 100);
  const available = balance ? Math.round(balance.available * 100) : 0;
  const amountError =
    !amount || !Number.isFinite(cents) || cents <= 0
      ? "Enter the amount to withdraw."
      : cents > available
        ? `That is more than what is available (${formatMoney(available / 100)}).`
        : null;
  const reasonError = reason.trim().length < 3 ? "Say what the money is for." : null;
  const canReview = !amountError && !reasonError && !!date;

  function resetForm() {
    setOpen(false);
    setReview(false);
    setAmount("");
    setDate(todayIso());
    setReason("");
    setCollectedBy("");
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.post("/api/withdrawals", {
        source,
        levyId,
        amount,
        date,
        reason: reason.trim(),
        collectedBy: collectedBy.trim(),
      });
      setNotice(`${formatMoney(cents / 100)} withdrawn from ${poolName} and recorded.`);
      resetForm();
      await load();
    } catch (err) {
      setReview(false);
      setError(err instanceof ApiError ? err.message : "Couldn't record that withdrawal — try again.");
    } finally {
      setBusy(false);
    }
  }

  async function reverse(id: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.post(`/api/withdrawals/${id}/reverse`, { reason: reverseReason.trim() });
      setNotice("Withdrawal reversed — the money is back in the balance.");
      setReversingId(null);
      setReverseReason("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reverse that withdrawal — try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-6 flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="font-semibold text-foreground">Withdrawals</h2>
          <p className="text-xs text-muted mt-0.5">
            A record of money the church has taken out of {poolName}. Only church admins can see and add these.
          </p>
        </div>
        {!open && (
          <button
            className="btn btn-primary"
            disabled={!balance || balance.available <= 0}
            onClick={() => {
              setOpen(true);
              setNotice(null);
              setError(null);
            }}
          >
            Withdraw money
          </button>
        )}
      </div>

      {balance && (
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-lg border border-border p-3">
            <p className="text-xs text-muted">Collected</p>
            <p className="text-lg font-semibold text-foreground">{formatMoney(balance.collected)}</p>
          </div>
          <div className="rounded-lg border border-border p-3">
            <p className="text-xs text-muted">Withdrawn</p>
            <p className="text-lg font-semibold text-foreground">{formatMoney(balance.withdrawn)}</p>
          </div>
          <div className="rounded-lg bg-primary-soft p-3">
            <p className="text-xs text-muted">Available</p>
            <p className="text-lg font-semibold text-foreground">{formatMoney(balance.available)}</p>
          </div>
        </div>
      )}

      {error && <div className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{error}</div>}
      {notice && <div className="text-sm text-success bg-success-soft rounded-lg px-3 py-2">{notice}</div>}

      {open && !review && (
        <form
          className="rounded-lg border border-border p-4 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (canReview) setReview(true);
          }}
        >
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Amount (GH₵)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={balance ? balance.available : undefined}
                className="input"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                autoFocus
              />
              {amount && amountError && <p className="text-xs text-danger">{amountError}</p>}
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-foreground">Date</label>
              <input type="date" max={todayIso()} className="input" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-foreground">What is it for?</label>
            <input
              className="input"
              placeholder="e.g. Pastor's monthly welfare, roofing sheets for the church building"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-foreground">Collected by / paid to (optional)</label>
            <input
              className="input"
              placeholder="e.g. Elder Kofi Mensah"
              value={collectedBy}
              onChange={(e) => setCollectedBy(e.target.value)}
              maxLength={120}
            />
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary" disabled={!canReview}>
              Review withdrawal
            </button>
            <button type="button" className="btn btn-secondary" onClick={resetForm}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {open && review && (
        <div className="rounded-lg border border-border p-4 flex flex-col gap-3">
          <p className="text-sm text-foreground">
            Withdraw <strong>{formatMoney(cents / 100)}</strong> from {poolName} on {formatDate(date)}?
          </p>
          <p className="text-sm text-muted">
            For: {reason.trim()}
            {collectedBy.trim() ? ` · ${collectedBy.trim()}` : ""}
          </p>
          <p className="text-xs text-muted">
            This is recorded under your name and can&apos;t be edited or deleted. If it&apos;s a mistake, you can
            reverse it afterwards.
          </p>
          <div className="flex gap-2">
            <button className="btn btn-primary" disabled={busy} onClick={submit}>
              {busy ? "Recording…" : "Confirm withdrawal"}
            </button>
            <button className="btn btn-secondary" disabled={busy} onClick={() => setReview(false)}>
              Back
            </button>
          </div>
        </div>
      )}

      <div>
        <h3 className="text-sm font-semibold text-foreground mb-2">History</h3>
        {!items ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted">No withdrawals yet.</p>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {items.map((w) => (
              <div key={w.id} className="py-3 flex flex-col gap-2">
                <div className="flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-4">
                  <div className="flex-1 min-w-0">
                    <p className={`font-medium text-foreground ${w.status === "reversed" ? "line-through opacity-60" : ""}`}>
                      {w.reason}
                    </p>
                    <p className="text-xs text-muted">
                      {[w.collectedBy ? `To ${w.collectedBy}` : null, w.recordedByName ? `Recorded by ${w.recordedByName}` : null]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </p>
                    {w.status === "reversed" && (
                      <p className="text-xs text-muted mt-0.5">
                        Reversed{w.reversedAt ? ` on ${formatDate(w.reversedAt.slice(0, 10))}` : ""}
                        {w.reversedByName ? ` by ${w.reversedByName}` : ""}: {w.reversalReason}
                      </p>
                    )}
                  </div>
                  <div className="text-sm text-muted sm:w-32">{formatDate(w.date)}</div>
                  <div
                    className={`font-semibold text-foreground sm:w-28 ${w.status === "reversed" ? "line-through opacity-60" : ""}`}
                  >
                    {formatMoney(w.amount)}
                  </div>
                  {w.status === "reversed" ? (
                    <span className="badge badge-muted self-start">Reversed</span>
                  ) : (
                    <button
                      className="btn btn-secondary !py-1 !px-3 text-xs self-start"
                      disabled={busy}
                      onClick={() => {
                        setReversingId(reversingId === w.id ? null : w.id);
                        setReverseReason("");
                        setError(null);
                      }}
                    >
                      Reverse
                    </button>
                  )}
                </div>
                {reversingId === w.id && (
                  <div className="bg-primary-soft rounded-lg p-3 flex flex-col gap-2">
                    <p className="text-xs text-muted">
                      This puts {formatMoney(w.amount)} back into the balance. The entry stays in the history, marked as
                      reversed.
                    </p>
                    <input
                      className="input"
                      placeholder="Why is it being reversed?"
                      value={reverseReason}
                      onChange={(e) => setReverseReason(e.target.value)}
                      maxLength={500}
                    />
                    <div className="flex gap-2">
                      <button
                        className="btn btn-danger !py-1 !px-3 text-xs"
                        disabled={busy || reverseReason.trim().length < 3}
                        onClick={() => reverse(w.id)}
                      >
                        Confirm reversal
                      </button>
                      <button className="btn btn-secondary !py-1 !px-3 text-xs" onClick={() => setReversingId(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
