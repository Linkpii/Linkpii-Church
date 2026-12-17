"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { formatDate } from "@/lib/utils";
import { StatTile } from "@/components/charts/StatTile";
import ProfileDetailsFields, {
  describeProfile,
  readProfileDetails,
  type ProfileDetails,
} from "@/components/ProfileDetailsFields";

type Visitor = ProfileDetails & {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  status: "visiting" | "converted";
  convertedMemberId: string | null;
  convertedAt: string | null;
  createdAt: string;
  // Only on people still visiting: how many different services they have
  // attended, how many their church requires, and whether this user (an
  // admin) may move them to member before they get there.
  servicesAttended?: number;
  requiredServices?: number;
  eligible?: boolean;
  canOverride?: boolean;
};

// A loose, friendly "how long have they been visiting" indicator, only to
// help judge "for a while" at a glance. What actually gates becoming a member
// is the number of services attended (see ServiceProgress below).
function timeSince(dateStr: string) {
  const ms = Date.now() - new Date(dateStr).getTime();
  const days = Math.floor(ms / (1000 * 60 * 60 * 24));
  if (days <= 0) return "added today";
  if (days === 1) return "added 1 day ago";
  if (days < 30) return `added ${days} days ago`;
  const months = Math.floor(days / 30);
  return months === 1 ? "added 1 month ago" : `added ${months} months ago`;
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

// "2 of 4 services" with a bar, or a green "ready" note once they've attended
// enough. A visitor with no phone number can't have visits counted.
function ServiceProgress({ v }: { v: Visitor }) {
  if (v.requiredServices === undefined || v.servicesAttended === undefined) return null;
  const attended = v.servicesAttended;
  const required = v.requiredServices;
  const pct = required === 0 ? 100 : Math.min(100, Math.round((attended / required) * 100));
  return (
    <div className="mt-1.5 flex flex-col gap-1 max-w-xs">
      <div className="flex items-center gap-2">
        {v.eligible ? (
          <span className="badge badge-success">Ready to become a member</span>
        ) : (
          <span className="badge badge-warning">
            {attended} of {plural(required, "service")} attended
          </span>
        )}
      </div>
      {required > 0 && (
        <div className="h-1.5 rounded-full bg-border overflow-hidden" aria-hidden="true">
          <div
            className="h-full rounded-full"
            style={{ width: `${pct}%`, background: v.eligible ? "var(--success)" : "var(--primary)" }}
          />
        </div>
      )}
      {!v.phone && <p className="text-xs text-muted">Add a phone number so their visits can be counted.</p>}
    </div>
  );
}

// What we know about them beyond name and phone, in a few short lines.
function VisitorDetails({ v }: { v: Visitor }) {
  const { traits, extras } = describeProfile(v);
  if (!traits && extras.length === 0) return null;
  return (
    <div className="mt-0.5 flex flex-col gap-0.5">
      {traits && <p className="text-xs text-foreground">{traits}</p>}
      {extras.map((line) => (
        <p key={line} className="text-xs text-muted">
          {line}
        </p>
      ))}
    </div>
  );
}

export default function VisitorsPage() {
  const [visitors, setVisitors] = useState<Visitor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);

  // How many services each visitor must attend first (set in Settings).
  const [required, setRequired] = useState<number | null>(null);

  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [convertGender, setConvertGender] = useState("");
  const [convertDepartment, setConvertDepartment] = useState("");

  async function load() {
    const res = await api.get<{ visitors: Visitor[]; requiredServices?: number }>("/api/visitors");
    setVisitors(res.visitors);
    setRequired(res.requiredServices ?? null);
  }

  useEffect(() => {
    load();
  }, []);

  const visiting = useMemo(() => (visitors || []).filter((v) => v.status === "visiting"), [visitors]);
  const converted = useMemo(() => (visitors || []).filter((v) => v.status === "converted"), [visitors]);

  async function addVisitor(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    try {
      await api.post("/api/visitors", {
        name: String(form.get("name") || ""),
        phone: String(form.get("phone") || ""),
        email: String(form.get("email") || ""),
        notes: String(form.get("notes") || ""),
        ...readProfileDetails(form),
      });
      formEl.reset();
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't add that visitor — try again.");
    } finally {
      setPending(false);
    }
  }

  function startEdit(v: Visitor) {
    setEditingId(v.id);
    setError(null);
  }

  async function saveEdit(e: React.FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    try {
      await api.patch(`/api/visitors/${id}`, {
        name: String(form.get("name") || ""),
        phone: String(form.get("phone") || ""),
        email: String(form.get("email") || ""),
        notes: String(form.get("notes") || ""),
        ...readProfileDetails(form),
      });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save those changes — try again.");
    } finally {
      setPending(false);
    }
  }

  async function removeVisitor(id: string) {
    setPending(true);
    try {
      await api.delete(`/api/visitors/${id}`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't delete that visitor — try again.");
    } finally {
      setPending(false);
    }
  }

  function startConvert(v: Visitor) {
    setConvertingId(v.id);
    setConvertGender(v.gender || "");
    setConvertDepartment(v.department || "");
    setError(null);
  }

  async function convertVisitor(v: Visitor) {
    setPending(true);
    setError(null);
    try {
      await api.post(`/api/visitors/${v.id}/convert-to-member`, {
        gender: convertGender,
        department: convertDepartment,
        // Only an admin moving someone before they've attended enough services.
        override: v.eligible === false && v.canOverride === true,
      });
      setConvertingId(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't convert that visitor — try again.");
    } finally {
      setPending(false);
    }
  }

  if (!visitors) return <p className="text-sm text-muted">Loading…</p>;

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Visitors</h1>
        <p className="text-sm text-muted mt-1">
          Keep a list of people who&apos;ve visited. A visitor can become a member after attending{" "}
          {required === null ? "a number of" : required === 0 ? "any number of" : plural(required, "service")}
          {required !== null && required > 0 ? "" : " services"}. Ushers wait until then; your church admin can move
          someone sooner. The number is set in Settings.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <StatTile label="Currently visiting" value={visiting.length} />
        <StatTile label="Converted to members" value={converted.length} />
      </div>

      {error && <div className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{error}</div>}

      <div className="card p-6">
        <h2 className="font-semibold text-foreground mb-4">Add a visitor</h2>
        <form onSubmit={addVisitor} className="flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-end flex-wrap">
            <div className="flex flex-col gap-1.5 flex-1 min-w-[160px]">
              <label className="text-sm font-medium text-foreground">Full name</label>
              <input name="name" required className="input" placeholder="Kwame Visitor" />
            </div>
            <div className="flex flex-col gap-1.5 flex-1 min-w-[150px]">
              <label className="text-sm font-medium text-foreground">Phone</label>
              <input name="phone" className="input" placeholder="024 000 0000" />
            </div>
            <div className="flex flex-col gap-1.5 flex-1 min-w-[150px]">
              <label className="text-sm font-medium text-foreground">Email (optional)</label>
              <input name="email" type="email" className="input" placeholder="kwame@email.com" />
            </div>
          </div>
          <ProfileDetailsFields />
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-foreground">Notes (optional)</label>
            <input name="notes" className="input" placeholder="How they heard about us, who invited them…" />
          </div>
          <button type="submit" disabled={pending} className="btn btn-primary self-start">
            {pending ? "Adding…" : "Add visitor"}
          </button>
        </form>
      </div>

      <div className="card p-6">
        <h2 className="font-semibold text-foreground mb-4">Visiting ({visiting.length})</h2>
        {visiting.length === 0 ? (
          <p className="text-sm text-muted">No one on the visitor list right now.</p>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {visiting.map((v) =>
              editingId === v.id ? (
                <form key={v.id} onSubmit={(e) => saveEdit(e, v.id)} className="py-3 flex flex-col gap-3">
                  <div className="flex flex-col sm:flex-row gap-3 flex-wrap">
                    <div className="flex flex-col gap-1.5 flex-1 min-w-[160px]">
                      <label className="text-sm font-medium text-foreground">Full name</label>
                      <input name="name" required className="input" defaultValue={v.name} />
                    </div>
                    <div className="flex flex-col gap-1.5 flex-1 min-w-[150px]">
                      <label className="text-sm font-medium text-foreground">Phone</label>
                      <input name="phone" className="input" defaultValue={v.phone || ""} />
                    </div>
                    <div className="flex flex-col gap-1.5 flex-1 min-w-[150px]">
                      <label className="text-sm font-medium text-foreground">Email (optional)</label>
                      <input name="email" type="email" className="input" defaultValue={v.email || ""} />
                    </div>
                  </div>
                  <ProfileDetailsFields defaults={v} open />
                  <div className="flex flex-col gap-1.5">
                    <label className="text-sm font-medium text-foreground">Notes (optional)</label>
                    <textarea name="notes" rows={2} className="input" defaultValue={v.notes || ""} />
                  </div>
                  <div className="flex gap-2">
                    <button type="submit" className="btn btn-primary !py-1 !px-3 text-xs" disabled={pending}>
                      {pending ? "Saving…" : "Save"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary !py-1 !px-3 text-xs"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div key={v.id} className="py-3 flex flex-col gap-2">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                    <div className="flex-1">
                      <p className="font-medium text-foreground">{v.name}</p>
                      <p className="text-xs text-muted">
                        {[v.phone, v.email].filter(Boolean).join(" · ") || "No contact info"} ·{" "}
                        {timeSince(v.createdAt)}
                      </p>
                      <VisitorDetails v={v} />
                      {v.notes && <p className="text-xs text-muted mt-0.5 whitespace-pre-line">{v.notes}</p>}
                      <ServiceProgress v={v} />
                    </div>
                    <div className="flex gap-2 flex-wrap">
                      {v.eligible === false && !v.canOverride ? (
                        <button
                          className="btn btn-primary !py-1 !px-3 text-xs"
                          disabled
                          title={`Can be moved after ${plural(v.requiredServices ?? 0, "service")}. Ask your church admin to move them sooner.`}
                        >
                          Convert to member
                        </button>
                      ) : (
                        <button
                          className={`btn ${v.eligible === false ? "btn-secondary" : "btn-primary"} !py-1 !px-3 text-xs`}
                          onClick={() => startConvert(v)}
                        >
                          {v.eligible === false ? "Move to member early" : "Convert to member"}
                        </button>
                      )}
                      <button className="btn btn-secondary !py-1 !px-3 text-xs" onClick={() => startEdit(v)}>
                        Edit
                      </button>
                      <button
                        className="btn btn-danger !py-1 !px-3 text-xs"
                        disabled={pending}
                        onClick={() => removeVisitor(v.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  {v.eligible === false && !v.canOverride && (
                    <p className="text-xs text-muted">
                      Can be moved to member after {plural(v.requiredServices ?? 0, "service")}. If they should join sooner,
                      ask your church admin.
                    </p>
                  )}
                  {convertingId === v.id && (
                    <div className="bg-primary-soft rounded-lg p-3 flex flex-col gap-2">
                      {v.eligible === false && (
                        <p className="text-xs text-warning">
                          {v.name} has attended {v.servicesAttended ?? 0} of {plural(v.requiredServices ?? 0, "service")}.
                          As church admin you can move them now, but your church&apos;s rule is{" "}
                          {plural(v.requiredServices ?? 0, "service")} first.
                        </p>
                      )}
                      <p className="text-xs text-muted">
                        This creates a full member profile for {v.name}. Any past visitor check-ins matching their
                        phone number will be linked to the new profile automatically.
                      </p>
                      <div className="flex gap-2 flex-wrap">
                        <select
                          className="input !w-auto"
                          value={convertGender}
                          onChange={(e) => setConvertGender(e.target.value)}
                        >
                          <option value="">Gender (optional)</option>
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                        </select>
                        <select
                          className="input !w-auto"
                          value={convertDepartment}
                          onChange={(e) => setConvertDepartment(e.target.value)}
                        >
                          <option value="">Department (optional)</option>
                          <option value="Youth">Youth</option>
                          <option value="Children">Children</option>
                          <option value="Men">Men</option>
                          <option value="Leader">Leader</option>
                          <option value="Women">Women</option>
                        </select>
                      </div>
                      <div className="flex gap-2">
                        <button
                          className="btn btn-primary !py-1 !px-3 text-xs"
                          disabled={pending}
                          onClick={() => convertVisitor(v)}
                        >
                          {v.eligible === false ? "Confirm early move" : "Confirm conversion"}
                        </button>
                        <button
                          className="btn btn-secondary !py-1 !px-3 text-xs"
                          onClick={() => setConvertingId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        )}
      </div>

      <div className="card p-6">
        <h2 className="font-semibold text-foreground mb-4">Converted ({converted.length})</h2>
        {converted.length === 0 ? (
          <p className="text-sm text-muted">No visitors have been converted to members yet.</p>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {converted.map((v) => (
              <div key={v.id} className="py-3 flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-foreground">{v.name}</p>
                  <p className="text-xs text-muted">Converted {v.convertedAt ? formatDate(v.convertedAt) : ""}</p>
                </div>
                {v.convertedMemberId && (
                  <Link href={`/admin/members/${v.convertedMemberId}`} className="btn btn-secondary !py-1 !px-3 text-xs">
                    View member
                  </Link>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
