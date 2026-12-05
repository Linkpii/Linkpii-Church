"use client";

import { useAuth } from "@/lib/auth-context";

// Shown instead of the app when someone has a saved sign-in but the server
// can't be reached (no signal, or the server is waking up). Their sign-in is
// NOT discarded — "Try again" simply asks the server again.
export default function ServerUnreachable() {
  const { retry } = useAuth();
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-6">
      <div className="max-w-sm text-center flex flex-col items-center gap-4">
        <h1 className="text-lg font-semibold text-foreground">You&apos;re offline</h1>
        <p className="text-sm text-muted">
          Linkpii can&apos;t reach the server right now. Check your internet connection or
          mobile data, then try again. You&apos;re still signed in.
        </p>
        <button type="button" onClick={retry} className="btn btn-primary">
          Try again
        </button>
      </div>
    </div>
  );
}
