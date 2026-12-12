"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { canvasToBlob, printPoster, renderVenuePoster } from "@/lib/venuePoster";

type VenueQr = { dataUrl: string; checkInUrl: string };

function fileSafe(name: string) {
  return name.trim().replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "") || "church";
}

export default function VenueQrPage() {
  const { user } = useAuth();
  const churchName = user?.churchName?.trim() || "Our Church";
  const [data, setData] = useState<VenueQr | null>(null);
  const [poster, setPoster] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<VenueQr>("/api/venue-qrcode")
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't load the QR code."));
  }, []);

  // The poster is drawn in the browser from the check-in address, so it always
  // matches the live link and the church's current name.
  useEffect(() => {
    if (!data) return;
    let cancelled = false;
    renderVenuePoster({ url: data.checkInUrl, churchName })
      .then((canvas) => {
        if (!cancelled) setPoster(canvas.toDataURL("image/png"));
      })
      .catch(() => {
        if (!cancelled) setPoster(null);
      });
    return () => {
      cancelled = true;
    };
  }, [data, churchName]);

  async function download() {
    if (!data) return;
    const canvas = await renderVenuePoster({ url: data.checkInUrl, churchName });
    const blob = await canvasToBlob(canvas);
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = `${fileSafe(churchName)}_checkin_poster.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  return (
    <div className="flex flex-col gap-6 max-w-lg">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Venue QR code</h1>
        <p className="text-muted text-sm mt-1">
          Print this poster and put it at the entrance. Any member can scan it with their own phone camera to check
          themselves in — no usher needed. It always checks people into whichever service is currently active.
        </p>
      </div>

      {error && <p className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{error}</p>}

      {data && (
        <div className="card p-6 flex flex-col items-center text-center gap-4">
          {poster ? (
            // The poster is always light (it gets printed), whatever theme the app is in.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={poster}
              alt={`Check-in poster for ${churchName}`}
              className="w-full max-w-sm rounded-xl border border-border bg-white shadow-sm"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.dataUrl} alt="Venue check-in QR code" className="w-64 h-64 rounded-xl border border-border bg-white" />
          )}
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={download} className="btn btn-primary" disabled={!poster}>
              Download poster (PNG)
            </button>
            <button type="button" onClick={() => poster && printPoster(poster)} className="btn btn-secondary" disabled={!poster}>
              Print
            </button>
            <a href={data.dataUrl} download="venue_checkin_qr.png" className="btn btn-secondary">
              QR code only
            </a>
          </div>
          <p className="text-xs text-muted break-all">{data.checkInUrl}</p>
        </div>
      )}

      <div className="card p-6">
        <h2 className="font-semibold text-foreground mb-2">Before printing</h2>
        <p className="text-sm text-muted">
          The poster prints on A4 paper. Members checking in this way need a browser location prompt to succeed — they
          must allow location access when asked, and their phone GPS needs to place them near the building. This is a
          permanent code: it never expires or changes, so print and laminate it once. It only works while a service is
          active and never replaces manual/usher check-in as a fallback.
        </p>
      </div>
    </div>
  );
}
