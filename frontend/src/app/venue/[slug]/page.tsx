"use client";

import { use, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import Image from "next/image";
import { locate, LocateError, type Fix } from "@/lib/locate";

type ChildOption = { id: string; name: string };

// When a location check fails the server also says how far away the phone
// seemed to be and what the allowed distance is, so the page can be specific.
type Failure = { ok: false; reason: string; distanceMeters?: number; radiusMeters?: number; accuracyMeters?: number | null };

type VerifyResult =
  | { ok: true; venueToken: string; member: { id: string; name: string }; children: ChildOption[] }
  | Failure;

type CheckInResult =
  | { ok: true; alreadyIn: boolean; memberName: string; serviceName: string }
  | Failure;

type Step =
  | "loading-church"
  | "unknown-church"
  | "locating"
  | "location-error"
  | "phone"
  | "verifying"
  | "session"
  | "result"
  | "visitor"
  | "visitor-submitting";

// Maps a backend `reason` code to a message a member (not a developer) can
// act on. Keep these specific — "something went wrong" isn't actionable
// when the real reason is "you're not close enough to the building".
// The message for a failed check-in. For "outside the premises" it says how far
// away the phone thought it was, so someone who IS at the church can tell the
// problem is their phone's location (and retry) rather than being told off.
function failureMessage(r: Failure): string {
  if (r.reason === "out_of_range" && r.distanceMeters !== undefined && r.radiusMeters !== undefined) {
    const away = r.distanceMeters >= 1000 ? `${(r.distanceMeters / 1000).toFixed(1)} km` : `${r.distanceMeters} m`;
    return `Your phone puts you about ${away} from the church, and check-in works within ${r.radiusMeters} m. If you are at the church, your phone's location is off — step outside or near a window and try again, or check in with an usher.`;
  }
  return REASON_MESSAGES[r.reason] || "Please see an usher for help.";
}

// Failures that are about the phone's location, where "Try again" should read
// the location afresh rather than reuse the old reading.
const LOCATION_REASONS = new Set(["out_of_range", "low_accuracy", "invalid_location"]);

const REASON_MESSAGES: Record<string, string> = {
  out_of_range: "You appear to be outside the premises. Please check in with an usher instead.",
  low_accuracy:
    "Your phone couldn't pinpoint your location well enough. Step outside or near a window, make sure location is on and set to precise, then try again — or check in with an usher.",
  invalid_location: "We couldn't read your device's location. Please try again.",
  not_configured: "Location check-in isn't set up yet — please see an usher.",
  no_active_service: "No service is active right now. Please check in with an usher instead.",
  not_found: "We couldn't find that phone number on file. Double-check it and try again, or see an usher.",
  invalid_member: "We couldn't find that record — please try again.",
  inactive_member: "This record is inactive. Please see an usher for help.",
  rate_limited: "Too many attempts — please wait a few minutes and try again, or see an usher.",
  invalid_request: "Something was missing from that request. Please try again.",
  unknown_church: "We don't recognize this check-in link. Please ask your church for their current QR code or link.",
  session_expired: "Your session timed out — please verify again.",
  not_your_child: "That child isn't linked to your record — please see an usher.",
};

export default function VenueCheckInPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const [step, setStep] = useState<Step>("loading-church");
  const [churchName, setChurchName] = useState<string | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const coordsRef = useRef<Fix | null>(null);
  const [locateNote, setLocateNote] = useState<string | null>(null);

  const [phone, setPhone] = useState("");
  const [verifyError, setVerifyError] = useState<string | null>(null);

  // First-time visitors (not yet a member) type their own name + phone here
  // so an usher can follow up about membership — no venueToken/session
  // needed since there's no existing identity to scope one to.
  const [visitorName, setVisitorName] = useState("");
  const [visitorPhone, setVisitorPhone] = useState("");
  const [visitorError, setVisitorError] = useState<string | null>(null);

  // Set once verify succeeds — everything in the "session" step is scoped
  // to this token, which the backend ties to exactly one member.
  const [session, setSession] = useState<{ venueToken: string; memberName: string; children: ChildOption[] } | null>(
    null
  );
  const [actionResult, setActionResult] = useState<{ label: string; result: CheckInResult } | null>(null);
  const [actingOn, setActingOn] = useState<string | null>(null); // "self" | childId | null

  const [result, setResult] = useState<CheckInResult | null>(null);

  // First, confirm this link points at a real, active church — a bad or
  // mistyped slug should say so clearly rather than silently behaving like
  // an empty form.
  useEffect(() => {
    api
      .get<{ church: { name: string; slug: string } }>(`/api/churches/${encodeURIComponent(slug)}`)
      .then((res) => {
        setChurchName(res.church.name);
        setStep("locating");
      })
      .catch(() => setStep("unknown-church"));
  }, [slug]);

  // Request location once the church is confirmed — nothing else on this
  // page can proceed without it, so there's no point asking later. Waits a few
  // seconds for a precise fix rather than taking the first (often rough) one.
  useEffect(() => {
    if (step !== "locating") return;
    setLocateNote(null);
    const job = locate({
      onProgress: (fix) => setLocateNote(`Location found (accurate to about ${Math.round(fix.accuracy)} m) — improving…`),
    });
    let live = true;
    job.result
      .then((fix) => {
        if (!live) return;
        coordsRef.current = fix;
        setStep("phone");
      })
      .catch((err) => {
        if (!live) return;
        const why = err instanceof LocateError ? err.why : "unavailable";
        setLocationError(
          why === "denied"
            ? "Location access was denied. Please allow location for this site and reload, or check in with an usher instead."
            : why === "unsupported"
              ? "This browser doesn't support location. Please check in with an usher instead."
              : "We couldn't get your location. Turn on your phone's location (precise/high accuracy), step outside or near a window, and try again — or check in with an usher."
        );
        setStep("location-error");
      });
    return () => {
      live = false;
      job.cancel();
    };
  }, [step]);

  function retryLocation() {
    setStep("locating");
    setLocationError(null);
  }

  // The whole identity check is just this: phone number + being on-site.
  // No name search, no picking yourself out of a list — the backend looks
  // the member up by phone directly, scoped to this one church.
  async function submitVerify(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!coordsRef.current) return;
    setVerifyError(null);
    setStep("verifying");
    try {
      const data = await api.post<VerifyResult>("/api/attendance/venue-verify", {
        slug,
        phone,
        lat: coordsRef.current.lat,
        lng: coordsRef.current.lng,
        accuracy: coordsRef.current.accuracy,
      });
      if (!data.ok) {
        if (data.reason === "not_found") {
          setVerifyError(REASON_MESSAGES.not_found);
          setStep("phone");
          return;
        }
        setResult(data);
        setStep("result");
        return;
      }
      setSession({ venueToken: data.venueToken, memberName: data.member.name, children: data.children });
      setActionResult(null);
      setStep("session");
    } catch (err) {
      // A thrown error here means the request itself failed (network,
      // CORS, or the backend rejected it outright — e.g. a stale deployment
      // still running the old venue-verify contract that expects a
      // memberId this page no longer sends). Logged so it's diagnosable
      // from the browser console instead of only ever showing the same
      // generic message no matter the real cause.
      console.error("venue-verify request failed:", err);
      setResult({ ok: false, reason: "invalid_request" });
      setStep("result");
    }
  }

  async function checkInSelf() {
    if (!session) return;
    setActingOn("self");
    try {
      const data = await api.post<CheckInResult>("/api/attendance/venue-checkin-self", {
        venueToken: session.venueToken,
        lat: coordsRef.current?.lat,
        lng: coordsRef.current?.lng,
      });
      setActionResult({ label: session.memberName, result: data });
    } catch {
      setActionResult({ label: session.memberName, result: { ok: false, reason: "invalid_request" } });
    } finally {
      setActingOn(null);
    }
  }

  async function checkInChild(child: ChildOption) {
    if (!session) return;
    setActingOn(child.id);
    try {
      const data = await api.post<CheckInResult>("/api/attendance/venue-checkin-child", {
        venueToken: session.venueToken,
        childId: child.id,
        lat: coordsRef.current?.lat,
        lng: coordsRef.current?.lng,
      });
      setActionResult({ label: child.name, result: data });
    } catch {
      setActionResult({ label: child.name, result: { ok: false, reason: "invalid_request" } });
    } finally {
      setActingOn(null);
    }
  }

  function startOver() {
    setPhone("");
    setVerifyError(null);
    setResult(null);
    setSession(null);
    setActionResult(null);
    setVisitorName("");
    setVisitorPhone("");
    setVisitorError(null);
    setStep("phone");
  }

  function goToVisitor() {
    setVerifyError(null);
    setVisitorError(null);
    setStep("visitor");
  }

  // A visitor has no phone number on file to verify — just the same on-site
  // location check as everyone else, then their name (required) and phone
  // (optional, so an usher can follow up if they're interested in joining).
  async function submitVisitor(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!coordsRef.current) return;
    setVisitorError(null);
    setStep("visitor-submitting");
    try {
      const data = await api.post<CheckInResult>("/api/attendance/venue-checkin-visitor", {
        slug,
        name: visitorName,
        phone: visitorPhone,
        lat: coordsRef.current.lat,
        lng: coordsRef.current.lng,
        accuracy: coordsRef.current.accuracy,
      });
      setResult(data);
      setStep("result");
    } catch (err) {
      console.error("venue-checkin-visitor request failed:", err);
      setResult({ ok: false, reason: "invalid_request" });
      setStep("result");
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-background">
      <div className="card p-8 max-w-sm w-full">
        <div className="text-center mb-6">
          <Image src="/linkpii-logo.jpg" alt="Linkpii" width={48} height={48} className="rounded-full object-cover mx-auto mb-3" />
          <h1 className="text-xl font-semibold text-foreground">Welcome{churchName ? ` to ${churchName}` : ""}!</h1>
          <p className="text-muted text-sm mt-1">
            We&apos;re glad you&apos;re here. Just enter your phone number below to check yourself in — and your
            children too, if they&apos;re with you today.
          </p>
        </div>

        {step === "loading-church" && <p className="text-sm text-muted text-center py-6">Loading…</p>}

        {step === "unknown-church" && (
          <p className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">
            {REASON_MESSAGES.unknown_church}
          </p>
        )}

        {step === "locating" && (
          <div className="text-center py-6">
            <p className="text-sm text-muted">Finding your exact location…</p>
            <p className="text-xs text-muted mt-2">
              {locateNote || "This can take up to 15 seconds. Please keep this page open."}
            </p>
          </div>
        )}

        {step === "location-error" && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{locationError}</p>
            <button onClick={retryLocation} className="btn btn-primary">
              Try again
            </button>
          </div>
        )}

        {(step === "phone" || step === "verifying") && (
          <form onSubmit={submitVerify} className="flex flex-col gap-3">
            {verifyError && <div className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{verifyError}</div>}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="phone" className="text-sm font-medium text-foreground">
                Your phone number
              </label>
              <input
                id="phone"
                type="tel"
                required
                autoFocus
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="input"
                placeholder="024 000 0000"
              />
              <p className="text-xs text-muted">Enter the phone number on file with the church.</p>
            </div>
            <button type="submit" disabled={step === "verifying"} className="btn btn-primary">
              {step === "verifying" ? "Checking…" : "Continue"}
            </button>
            <button type="button" onClick={goToVisitor} className="text-xs text-muted hover:text-foreground mt-1">
              New here? Check in as a visitor
            </button>
          </form>
        )}

        {(step === "visitor" || step === "visitor-submitting") && (
          <form onSubmit={submitVisitor} className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              Glad you&apos;re here! Just your name (and phone, if you&apos;d like an usher to follow up about
              joining the church).
            </p>
            {visitorError && (
              <div className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{visitorError}</div>
            )}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="visitor-name" className="text-sm font-medium text-foreground">
                Your name
              </label>
              <input
                id="visitor-name"
                type="text"
                required
                autoFocus
                value={visitorName}
                onChange={(e) => setVisitorName(e.target.value)}
                className="input"
                placeholder="Full name"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="visitor-phone" className="text-sm font-medium text-foreground">
                Phone number <span className="text-muted font-normal">(optional)</span>
              </label>
              <input
                id="visitor-phone"
                type="tel"
                value={visitorPhone}
                onChange={(e) => setVisitorPhone(e.target.value)}
                className="input"
                placeholder="024 000 0000"
              />
            </div>
            <button type="submit" disabled={step === "visitor-submitting"} className="btn btn-primary">
              {step === "visitor-submitting" ? "Checking in…" : "Check in as a visitor"}
            </button>
            <button type="button" onClick={startOver} className="text-xs text-muted hover:text-foreground mt-1">
              Actually, I&apos;m a member — go back
            </button>
          </form>
        )}

        {step === "session" && session && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              Verified as <span className="font-semibold text-foreground">{session.memberName}</span>. Check
              yourself in, or check in one of your children below.
            </p>

            {actionResult && (
              <div
                className={`text-sm rounded-lg px-3 py-2 ${
                  actionResult.result.ok ? "text-success bg-success-soft" : "text-danger bg-danger-soft"
                }`}
              >
                {actionResult.result.ok
                  ? `${actionResult.label}: ${actionResult.result.alreadyIn ? "already checked in" : "checked in!"}`
                  : `${actionResult.label}: ${REASON_MESSAGES[actionResult.result.reason] || "Couldn't check in — please see an usher."}`}
              </div>
            )}

            <button onClick={checkInSelf} disabled={actingOn !== null} className="btn btn-primary">
              {actingOn === "self" ? "Checking in…" : `Check myself in (${session.memberName.split(" ")[0]})`}
            </button>

            {session.children.length > 0 && (
              <div className="flex flex-col gap-2 mt-2">
                <p className="text-xs font-medium text-muted uppercase tracking-wide">Your children</p>
                {session.children.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => checkInChild(c)}
                    disabled={actingOn !== null}
                    className="btn btn-secondary"
                  >
                    {actingOn === c.id ? "Checking in…" : `Check in ${c.name}`}
                  </button>
                ))}
              </div>
            )}

            <button onClick={startOver} className="text-xs text-muted hover:text-foreground mt-2">
              Done — start over
            </button>
          </div>
        )}

        {step === "result" && result && (
          <div className="text-center">
            {result.ok ? (
              <>
                <div
                  className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 text-2xl"
                  style={{ background: "var(--success-soft)", color: "var(--success)" }}
                >
                  ✓
                </div>
                <h2 className="text-lg font-semibold text-foreground">
                  {result.alreadyIn ? "Already checked in" : "You're checked in!"}
                </h2>
                <p className="text-muted text-sm mt-2">
                  {result.memberName} · {result.serviceName}
                </p>
              </>
            ) : (
              <>
                <div
                  className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 text-2xl"
                  style={{ background: "var(--warning-soft)", color: "var(--warning)" }}
                >
                  !
                </div>
                <h2 className="text-lg font-semibold text-foreground">Couldn&apos;t check you in</h2>
                <p className="text-muted text-sm mt-2">{failureMessage(result)}</p>
                <button
                  onClick={() => {
                    if (LOCATION_REASONS.has(result.reason)) {
                      // Read the location afresh — the old reading is what failed.
                      setResult(null);
                      setSession(null);
                      setVerifyError(null);
                      retryLocation();
                    } else {
                      startOver();
                    }
                  }}
                  className="btn btn-secondary mt-4"
                >
                  Try again
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
