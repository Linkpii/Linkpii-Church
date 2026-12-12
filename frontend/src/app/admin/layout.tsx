"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import RequireAuth from "@/components/RequireAuth";
import Image from "next/image";
import ThemeToggle from "@/components/ThemeToggle";

type NavItem = { href: string; label: string; adminOnly?: boolean };

const NAV_ITEMS: NavItem[] = [
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/services", label: "Services" },
  { href: "/admin/members", label: "Members" },
  { href: "/admin/visitors", label: "Visitors" },
  { href: "/admin/tithes", label: "Tithes" },
  { href: "/admin/levies", label: "Levies" },
  { href: "/admin/assets", label: "Assets" },
  { href: "/admin/analytics", label: "Analytics" },
  { href: "/scan", label: "Scan / Check-in" },
  { href: "/admin/venue-qr", label: "Venue QR" },
  { href: "/admin/billing", label: "Billing", adminOnly: true },
  { href: "/admin/settings", label: "Settings", adminOnly: true },
];

// "/admin" is a prefix of every other admin route, so it needs an exact
// match to avoid lighting up "Dashboard" on every single admin page —
// everything else is active on its own path AND any nested route below it
// (e.g. "/admin/services" stays highlighted while viewing
// "/admin/services/<id>").
function isNavItemActive(pathname: string, href: string) {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavLink({ href, label, active }: { href: string; label: string; active: boolean }) {
  const base = "px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0";
  const state = active
    ? "bg-primary-soft text-primary font-medium"
    : "text-muted hover:text-foreground hover:bg-primary-soft";
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={`${base} ${state}`}>
      {label}
    </Link>
  );
}

function AdminShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const visibleItems = NAV_ITEMS.filter((item) => !item.adminOnly || user?.role === "admin");

  function signOut() {
    logout();
    router.replace("/login");
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="border-b border-border bg-surface sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex items-center justify-between gap-3 h-16">
          <Link href="/admin" className="flex items-center gap-2 font-semibold text-foreground min-w-0">
            <Image src="/linkpii-logo.jpg" alt="Linkpii" width={32} height={32} className="rounded-full object-cover shrink-0" />
            <span className="truncate">Linkpii Church Management</span>
          </Link>
          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:flex flex-col items-end leading-tight">
              <span className="text-sm text-foreground font-medium whitespace-nowrap">{user?.name}</span>
              {user?.churchName && <span className="text-xs text-muted whitespace-nowrap">{user.churchName}</span>}
            </div>
            <ThemeToggle />
            <button onClick={signOut} className="btn btn-secondary !py-1.5 !px-3 text-xs whitespace-nowrap">
              Sign out
            </button>
          </div>
        </div>
        {/* One scrollable row of tabs for every screen size — with a dozen
            sections a single header row ran out of room on laptops and
            pushed "Sign out" off the screen. */}
        <nav
          aria-label="Main"
          className="max-w-6xl mx-auto flex items-center gap-1 text-sm px-4 sm:px-6 pb-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {visibleItems.map((item) => (
            <NavLink
              key={item.href}
              href={item.href}
              label={item.href === "/scan" ? "Scan / Check-in" : item.label}
              active={isNavItemActive(pathname, item.href)}
            />
          ))}
        </nav>
      </header>
      {user?.billingRestricted && pathname !== "/admin/billing" && (
        <div className="bg-warning-soft border-b border-border px-4 sm:px-6 py-2.5">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-3 flex-wrap text-sm">
            <span className="text-foreground">
              Your one-week free trial has ended — you can still view your existing data, but checking someone in,
              adding a member, and other changes are paused until you pay.
            </span>
            <Link href="/admin/billing" className="btn btn-primary !py-1 !px-3 text-xs whitespace-nowrap">
              Pay now
            </Link>
          </div>
        </div>
      )}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">{children}</main>
    </div>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      <AdminShell>{children}</AdminShell>
    </RequireAuth>
  );
}
