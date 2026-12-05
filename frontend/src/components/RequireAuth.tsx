"use client";

import { useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import ServerUnreachable from "@/components/ServerUnreachable";

export default function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading, unreachable } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!loading && !user && !unreachable) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [loading, user, unreachable, router, pathname]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <p className="text-sm text-muted">Loading…</p>
      </div>
    );
  }

  if (unreachable) return <ServerUnreachable />;

  if (!user) return null; // redirect effect above is about to kick in

  return <>{children}</>;
}
