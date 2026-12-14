"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { telHref, whatsappHref } from "@/lib/utils";
import AddMemberForm from "./AddMemberForm";
import MemberImport from "./MemberImport";
import { StatTile } from "@/components/charts/StatTile";
import { MagnitudeBarChart } from "@/components/charts/MagnitudeBarChart";
import { CategoricalBreakdownChart } from "@/components/charts/CategoricalBreakdownChart";

type Member = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  active: boolean;
  gender: string | null;
  department: string | null;
  createdAt: string;
};

// A member's child, dependent — added from that member's own profile page
// (ChildrenSection), but surfaced here too, clearly marked, so the Members
// page is a complete picture of everyone registered, not members-only.
type ChildRow = {
  id: string;
  name: string;
  parentMemberId: string;
  parentName: string | null;
  parentPhone: string | null;
  gender: string | null;
  department: string | null;
  active: boolean;
  createdAt: string;
};

type ListRow = { kind: "member"; member: Member } | { kind: "child"; child: ChildRow };

type SortKey = "name" | "newest" | "oldest" | "department";

const SORT_LABELS: Record<SortKey, string> = {
  name: "Name (A–Z)",
  newest: "Newest first",
  oldest: "Oldest first",
  department: "Department",
};

// Same enum every "Department" field in the app already uses (Member and
// Child forms alike) — a filter here must offer exactly these, nothing more.
const DEPARTMENTS = ["Youth", "Children", "Men", "Leader", "Women"];

// How many people the list shows at first, and how many more each press of
// "Load more" adds. Churches can have hundreds of people; this keeps the page
// quick and short until someone asks for more.
const PAGE_SIZE = 30;

// Up to two letters for a row's avatar circle — first + last initial, or
// the first two letters of a single-word name.
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// A member's avatar is gold (the same accent as the rest of the app); a
// child's is a quieter neutral tone — a second, softer cue alongside the
// "Child" badge that doesn't rely on reading text to tell them apart at a
// glance.
// Hidden below the `sm` breakpoint — on a narrow phone it only crowds out
// the name/badge text, which matters more than the decoration there.
function Avatar({ name, kind }: { name: string; kind: "member" | "child" }) {
  return (
    <div
      className={`hidden sm:flex w-10 h-10 rounded-full items-center justify-center text-sm font-semibold shrink-0 ${
        kind === "member" ? "bg-primary-soft text-primary" : "bg-border text-muted"
      }`}
      aria-hidden="true"
    >
      {initials(name)}
    </div>
  );
}

export default function MembersPage() {
  const [active, setActive] = useState<Member[] | null>(null);
  const [inactive, setInactive] = useState<Member[]>([]);
  const [activeChildren, setActiveChildren] = useState<ChildRow[]>([]);
  const [inactiveChildren, setInactiveChildren] = useState<ChildRow[]>([]);
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("name");
  const [departmentFilter, setDepartmentFilter] = useState("");
  // How many rows are showing. Remembered per search/sort/filter combination:
  // a new combination starts again at the first page.
  const filterKey = `${query}|${sortBy}|${departmentFilter}`;
  const [shown, setShown] = useState<{ key: string; count: number }>({ key: "", count: PAGE_SIZE });
  const visibleCount = shown.key === filterKey ? shown.count : PAGE_SIZE;

  async function load() {
    const [activeRes, inactiveRes, activeChildrenRes, inactiveChildrenRes] = await Promise.all([
      api.get<{ members: Member[] }>("/api/members?active=true"),
      api.get<{ members: Member[] }>("/api/members?active=false"),
      api.get<{ children: ChildRow[] }>("/api/children?active=true"),
      api.get<{ children: ChildRow[] }>("/api/children?active=false"),
    ]);
    setActive(activeRes.members);
    setInactive(inactiveRes.members);
    setActiveChildren(activeChildrenRes.children);
    setInactiveChildren(inactiveChildrenRes.children);
  }

  useEffect(() => {
    load();
  }, []);

  const filteredSortedRows = useMemo(() => {
    if (!active) return null;
    const q = query.trim().toLowerCase();

    const memberRows: ListRow[] = active
      .filter(
        (m) =>
          !q ||
          m.name.toLowerCase().includes(q) ||
          (m.phone || "").toLowerCase().includes(q) ||
          (m.email || "").toLowerCase().includes(q)
      )
      .map((member) => ({ kind: "member" as const, member }));

    const childRows: ListRow[] = activeChildren
      .filter(
        (c) =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          (c.parentName || "").toLowerCase().includes(q) ||
          (c.parentPhone || "").toLowerCase().includes(q)
      )
      .map((child) => ({ kind: "child" as const, child }));

    const nameOf = (r: ListRow) => (r.kind === "member" ? r.member.name : r.child.name);
    const createdAtOf = (r: ListRow) => (r.kind === "member" ? r.member.createdAt : r.child.createdAt);
    // A child can now have their own department too — fall back to the same
    // "no department" bucket a department-less member already falls into
    // only when the child's own field is unset.
    const departmentOf = (r: ListRow) => (r.kind === "member" ? r.member.department : r.child.department);

    let rows = [...memberRows, ...childRows];
    if (departmentFilter) {
      rows = rows.filter((r) => departmentOf(r) === departmentFilter);
    }

    rows.sort((a, b) => {
      switch (sortBy) {
        case "newest":
          return new Date(createdAtOf(b)).getTime() - new Date(createdAtOf(a)).getTime();
        case "oldest":
          return new Date(createdAtOf(a)).getTime() - new Date(createdAtOf(b)).getTime();
        case "department":
          return (departmentOf(a) || "￿").localeCompare(departmentOf(b) || "￿") || nameOf(a).localeCompare(nameOf(b));
        case "name":
        default:
          return nameOf(a).localeCompare(nameOf(b));
      }
    });
    return rows;
  }, [active, activeChildren, query, sortBy, departmentFilter]);

  const departmentChartData = useMemo(() => {
    if (!active) return [];
    const counts = new Map<string, number>();
    for (const m of active) {
      const key = m.department || "No department";
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([label, value]) => ({ label, value }));
  }, [active]);

  // Separate from the member chart above (kept exactly as it was) — a
  // church wanted to see children's own department split out on its own,
  // not merged into the member count.
  const childDepartmentChartData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of activeChildren) {
      const key = c.department || "No department";
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([label, value]) => ({ label, value }));
  }, [activeChildren]);

  // Fixed order (Male, Female, Not specified) so a gender's color/position
  // never shifts as counts change — same convention as the analytics
  // page's check-in-method chart.
  const genderChartData = useMemo(() => {
    if (!active) return [];
    const counts = { Male: 0, Female: 0, "Not specified": 0 };
    for (const m of active) {
      if (m.gender === "Male") counts.Male++;
      else if (m.gender === "Female") counts.Female++;
      else counts["Not specified"]++;
    }
    return Object.entries(counts)
      .filter(([, value]) => value > 0)
      .map(([label, value]) => ({ label, value }));
  }, [active]);

  const totalMembers = (active?.length ?? 0) + inactive.length;
  const totalChildren = activeChildren.length + inactiveChildren.length;
  const totalPeople = totalMembers + totalChildren;
  const showChildChart = activeChildren.length > 0;

  const visibleRows = filteredSortedRows ? filteredSortedRows.slice(0, visibleCount) : null;
  const remaining = filteredSortedRows ? Math.max(0, filteredSortedRows.length - visibleCount) : 0;

  let emptyMessage = "No members yet — add your first one above.";
  if (query && departmentFilter) emptyMessage = "No members or children match your search in that department.";
  else if (query) emptyMessage = "No members or children match your search.";
  else if (departmentFilter) emptyMessage = "No members or children in that department yet.";

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-semibold text-foreground tracking-tight">Members</h1>
        <p className="text-muted text-sm mt-1">Everyone registered at your church.</p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="card p-5 border-l-4" style={{ borderLeftColor: "var(--primary)" }}>
          <p className="text-sm text-muted">Total people</p>
          <p className="text-3xl font-semibold text-foreground mt-1">{active === null ? "…" : totalPeople.toLocaleString()}</p>
          <p className="text-xs text-muted mt-1">
            {active === null ? "…" : totalMembers.toLocaleString()} members · {totalChildren.toLocaleString()} children
          </p>
        </div>
        <StatTile label="Total members" value={active === null ? "…" : totalMembers.toLocaleString()} />
        <StatTile label="Active" value={active === null ? "…" : active.length.toLocaleString()} />
        <StatTile label="Inactive" value={inactive.length.toLocaleString()} />
      </div>

      {((active !== null && active.length > 0) || showChildChart) && (
        <div className={`grid gap-4 ${showChildChart ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
          {active !== null && active.length > 0 && (
            <div className="card p-6">
              <h2 className="font-semibold text-foreground mb-1">Members by department</h2>
              <p className="text-xs text-muted mb-4">Active members only.</p>
              <MagnitudeBarChart data={departmentChartData} />
            </div>
          )}
          {active !== null && active.length > 0 && (
            <div className="card p-6">
              <h2 className="font-semibold text-foreground mb-1">Members by gender</h2>
              <p className="text-xs text-muted mb-4">Active members only.</p>
              <CategoricalBreakdownChart data={genderChartData} />
            </div>
          )}
          {showChildChart && (
            <div className="card p-6">
              <h2 className="font-semibold text-foreground mb-1">Children by department</h2>
              <p className="text-xs text-muted mb-4">Active children only.</p>
              <MagnitudeBarChart data={childDepartmentChartData} />
            </div>
          )}
        </div>
      )}

      <div className="card p-6">
        <h2 className="font-semibold text-foreground mb-4">Add a member</h2>
        <AddMemberForm onAdded={load} />
      </div>

      <MemberImport onImported={load} />

      <div className="card overflow-hidden">
        <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between flex-wrap p-5 border-b border-border">
          <input
            type="search"
            placeholder="Search by name, phone, or email…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="input sm:max-w-xs"
          />
          <div className="flex items-center gap-3 flex-wrap">
            <label className="flex items-center gap-2 text-sm text-muted">
              Department
              <select
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                className="input !w-auto py-1.5"
              >
                <option value="">All departments</option>
                {DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-muted">
              Sort by
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value as SortKey)} className="input !w-auto py-1.5">
                {Object.entries(SORT_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="divide-y divide-border">
          {filteredSortedRows === null && <p className="p-5 text-sm text-muted">Loading…</p>}
          {filteredSortedRows?.length === 0 && <p className="p-5 text-sm text-muted">{emptyMessage}</p>}
          {visibleRows?.map((row) =>
            row.kind === "member" ? (
              <div
                key={`m-${row.member.id}`}
                className="flex items-center justify-between gap-3 px-5 py-4 hover:bg-primary-soft/40 transition-colors"
              >
                <Link href={`/admin/members/${row.member.id}`} className="min-w-0 flex-1 flex items-center gap-3">
                  <Avatar name={row.member.name} kind="member" />
                  <div className="min-w-0">
                    <p className="font-medium text-foreground truncate">{row.member.name}</p>
                    <p className="text-xs text-muted truncate">
                      {row.member.phone || row.member.email || "No contact info"}
                      {row.member.gender ? ` · ${row.member.gender}` : ""}
                      {row.member.department ? ` · ${row.member.department}` : ""}
                    </p>
                  </div>
                </Link>
                <div className="flex items-center gap-2 shrink-0">
                  {row.member.phone && (
                    <>
                      <a
                        href={telHref(row.member.phone)}
                        onClick={(e) => e.stopPropagation()}
                        className="btn btn-secondary !px-2.5 !py-1.5 text-xs"
                        title={`Call ${row.member.name}`}
                      >
                        📞
                      </a>
                      <a
                        href={whatsappHref(row.member.phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="btn btn-secondary !px-2.5 !py-1.5 text-xs"
                        title={`WhatsApp ${row.member.name}`}
                      >
                        💬
                      </a>
                    </>
                  )}
                  <Link href={`/admin/members/${row.member.id}`} className="text-xs font-semibold text-primary whitespace-nowrap">
                    View →
                  </Link>
                </div>
              </div>
            ) : (
              <div
                key={`c-${row.child.id}`}
                className="flex items-center justify-between gap-3 px-5 py-4 hover:bg-primary-soft/40 transition-colors"
              >
                <Link href={`/admin/members/${row.child.parentMemberId}`} className="min-w-0 flex-1 flex items-center gap-3">
                  <Avatar name={row.child.name} kind="child" />
                  <div className="min-w-0">
                    <p className="font-medium text-foreground truncate">
                      {row.child.name} <span className="badge badge-muted">Child</span>
                    </p>
                    <p className="text-xs text-muted truncate">
                      Child of {row.child.parentName || "unknown parent"}
                      {row.child.gender ? ` · ${row.child.gender}` : ""}
                      {row.child.department ? ` · ${row.child.department}` : ""}
                    </p>
                  </div>
                </Link>
                <div className="flex items-center gap-2 shrink-0">
                  {row.child.parentPhone && (
                    <>
                      <a
                        href={telHref(row.child.parentPhone)}
                        onClick={(e) => e.stopPropagation()}
                        className="btn btn-secondary !px-2.5 !py-1.5 text-xs"
                        title={`Call ${row.child.parentName || "parent"}`}
                      >
                        📞
                      </a>
                      <a
                        href={whatsappHref(row.child.parentPhone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="btn btn-secondary !px-2.5 !py-1.5 text-xs"
                        title={`WhatsApp ${row.child.parentName || "parent"}`}
                      >
                        💬
                      </a>
                    </>
                  )}
                  <Link href={`/admin/members/${row.child.parentMemberId}`} className="text-xs font-semibold text-primary whitespace-nowrap">
                    View parent →
                  </Link>
                </div>
              </div>
            )
          )}
        </div>

        {filteredSortedRows !== null && filteredSortedRows.length > 0 && (
          <div className="flex flex-col items-center gap-2 border-t border-border px-5 py-4">
            <p className="text-xs text-muted" aria-live="polite">
              Showing {Math.min(visibleCount, filteredSortedRows.length).toLocaleString()} of{" "}
              {filteredSortedRows.length.toLocaleString()}
            </p>
            {remaining > 0 && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShown({ key: filterKey, count: visibleCount + PAGE_SIZE })}
              >
                Load more ({Math.min(PAGE_SIZE, remaining)} more)
              </button>
            )}
          </div>
        )}
      </div>

      {(inactive.length > 0 || inactiveChildren.length > 0) && (
        <details className="card p-5">
          <summary className="cursor-pointer text-sm font-medium text-muted">
            {inactive.length} inactive member{inactive.length === 1 ? "" : "s"}
            {inactiveChildren.length > 0
              ? ` · ${inactiveChildren.length} inactive child${inactiveChildren.length === 1 ? "" : "ren"}`
              : ""}
          </summary>
          <div className="flex flex-col divide-y divide-border mt-3">
            {inactive.map((m) => (
              <Link
                key={`m-${m.id}`}
                href={`/admin/members/${m.id}`}
                className="py-2 flex items-center gap-3 text-sm text-muted hover:text-foreground"
              >
                <Avatar name={m.name} kind="member" />
                {m.name}
              </Link>
            ))}
            {inactiveChildren.map((c) => (
              <Link
                key={`c-${c.id}`}
                href={`/admin/members/${c.parentMemberId}`}
                className="py-2 flex items-center gap-3 text-sm text-muted hover:text-foreground"
              >
                <Avatar name={c.name} kind="child" />
                {c.name} <span className="text-xs">· Child of {c.parentName || "unknown parent"}</span>
              </Link>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
