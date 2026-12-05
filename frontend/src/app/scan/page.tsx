"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { isNetworkError, loadActiveService, saveActiveService } from "@/lib/offlineQueue";
import { formatDate } from "@/lib/utils";
import RequireAuth from "@/components/RequireAuth";
import LiveAttendance from "@/components/LiveAttendance";
import ManualCheckIn from "@/components/ManualCheckIn";
import CreateServiceForm from "../admin/services/CreateServiceForm";
import Scanner from "./Scanner";

type DashboardData = {
  activeService: { id: string; name: string; date: string } | null;
};

function ScanPageInner() {
  const { user } = useAuth();
  const userId = user?.id;
  const [service, setService] = useState<DashboardData["activeService"]>(null);
  const [loading, setLoading] = useState(true);
  // True when there's no connection and the kiosk opened using the service this
  // device last saw open — check-ins are then saved on the device (see
  // lib/offlineQueue.ts) and sent once it's back online.
  const [offlineMode, setOfflineMode] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<DashboardData>("/api/dashboard");
      setService(res.activeService);
      saveActiveService(userId, res.activeService);
      setOfflineMode(false);
      setLoadError(null);
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = loadActiveService(userId);
        if (cached) {
          setService(cached);
          setOfflineMode(true);
          setLoadError(null);
        } else {
          setLoadError(
            "You're offline, and this device hasn't seen an open service yet. Open the kiosk once while online, and it will work offline from then on."
          );
        }
      } else {
        setLoadError("Couldn't load the check-in kiosk — try again.");
      }
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  // Back online while running from the saved service: re-check which service
  // is really open now.
  useEffect(() => {
    const onOnline = () => load();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [load]);

  if (loading) return <p className="text-sm text-muted p-8">Loading…</p>;

  if (loadError && !service) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 bg-background">
        <div className="card p-8 max-w-md w-full text-center flex flex-col gap-4 items-center">
          <p className="text-sm text-muted">{loadError}</p>
          <button type="button" className="btn btn-primary" onClick={load}>
            Try again
          </button>
          <Link href="/admin" className="text-sm text-primary hover:underline">
            Back to dashboard
          </Link>
        </div>
      </div>
    );
  }

  if (!service) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 bg-background">
        <div className="card p-8 max-w-md w-full">
          <h1 className="text-lg font-semibold text-foreground mb-1">No service is active</h1>
          <p className="text-sm text-muted mb-5">Start a service before opening the check-in kiosk.</p>
          <CreateServiceForm onCreated={load} />
          <Link href="/admin" className="block text-center text-sm text-primary mt-5 hover:underline">
            Back to dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-surface">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-muted">Check-in kiosk</p>
            <h1 className="font-semibold text-foreground">
              {service.name} · {formatDate(service.date)}
            </h1>
          </div>
          <Link href="/admin" className="btn btn-secondary">
            Exit kiosk
          </Link>
        </div>
      </header>

      {offlineMode && (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-4">
          <p className="text-sm rounded-lg bg-warning-soft text-warning px-3 py-2">
            No connection. QR scans and walk-in visitors are saved on this device and sent automatically when you&apos;re
            back online. Searching for a member by name needs a connection.
          </p>
        </div>
      )}

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 grid lg:grid-cols-2 gap-6">
        <div className="flex flex-col gap-6">
          <Scanner serviceId={service.id} />
          <div className="card p-6">
            <h2 className="font-semibold text-foreground mb-4">Manual check-in</h2>
            <ManualCheckIn serviceId={service.id} />
          </div>
        </div>
        <LiveAttendance serviceId={service.id} />
      </main>
    </div>
  );
}

export default function ScanPage() {
  return (
    <RequireAuth>
      <ScanPageInner />
    </RequireAuth>
  );
}
