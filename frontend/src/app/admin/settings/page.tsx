"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { locate, LocateError } from "@/lib/locate";

type ChurchSettings = {
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  visitorMinServices?: number;
};

export default function SettingsPage() {
  const [church, setChurch] = useState<ChurchSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [pending, setPending] = useState(false);

  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [locateNote, setLocateNote] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [emailSaved, setEmailSaved] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSuccess, setEmailSuccess] = useState(false);
  const [emailPending, setEmailPending] = useState(false);

  useEffect(() => {
    api
      .get<{ church: ChurchSettings }>("/api/church/settings")
      .then((res) => {
        setChurch(res.church);
        setLatitude(res.church.latitude !== null ? String(res.church.latitude) : "");
        setLongitude(res.church.longitude !== null ? String(res.church.longitude) : "");
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Couldn't load your church's settings."));

    api
      .get<{ user: { email: string | null } }>("/api/auth/profile")
      .then((res) => {
        setEmailSaved(res.user.email);
        setEmail(res.user.email || "");
      })
      .catch(() => {
        /* Non-fatal — the email card just shows blank if this fails. */
      });
  }, []);

  async function onSaveEmail(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setEmailError(null);
    setEmailSuccess(false);
    setEmailPending(true);
    try {
      const res = await api.patch<{ user: { email: string | null } }>("/api/auth/profile", { email });
      setEmailSaved(res.user.email);
      setEmailSuccess(true);
    } catch (err) {
      setEmailError(err instanceof ApiError ? err.message : "Couldn't save — try again.");
    } finally {
      setEmailPending(false);
    }
  }

  function useMyLocation() {
    setLocating(true);
    setLocateError(null);
    setLocateNote(null);
    locate({ goodEnoughM: 25, settleMs: 15000, hardTimeoutMs: 30000 })
      .result.then((fix) => {
        setLatitude(String(fix.lat));
        setLongitude(String(fix.lng));
        const m = Math.round(fix.accuracy);
        setLocateNote(
          fix.accuracy <= 50
            ? `Location set — accurate to about ${m} m.`
            : `Location set, but only accurate to about ${m} m. That is too rough: this usually happens on a computer. Open this page on your phone, stand at the church entrance, and press this button again.`
        );
        setLocating(false);
      })
      .catch((err) => {
        setLocateError(
          err instanceof LocateError && err.why === "unsupported"
            ? "This browser doesn't support location — enter coordinates manually below."
            : "Couldn't get your location — allow location access (and turn on precise location), or enter coordinates manually below."
        );
        setLocating(false);
      });
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(false);
    const form = new FormData(e.currentTarget);
    setPending(true);
    try {
      const res = await api.patch<{ church: ChurchSettings }>("/api/church/settings", {
        name: String(form.get("name") || ""),
        phone: String(form.get("phone") || ""),
        latitude: latitude === "" ? null : Number(latitude),
        longitude: longitude === "" ? null : Number(longitude),
        radiusMeters: Number(form.get("radiusMeters") || 200),
        visitorMinServices: Number(form.get("visitorMinServices") ?? 4),
      });
      setChurch(res.church);
      setSuccess(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save — try again.");
    } finally {
      setPending(false);
    }
  }

  if (loadError) return <p className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2 max-w-lg">{loadError}</p>;
  if (!church) return <p className="text-sm text-muted">Loading…</p>;

  const venueUrl = `${typeof window !== "undefined" ? window.location.origin : ""}/venue/${church.slug}`;

  return (
    <div className="flex flex-col gap-6 max-w-lg">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Church settings</h1>
        <p className="text-muted text-sm mt-1">
          Your check-in link and self-check-in coverage area — only your own members and ushers ever see this.
        </p>
      </div>

      <div className="card p-6">
        <h2 className="font-semibold text-foreground mb-1">Your self-check-in link</h2>
        <p className="text-xs text-muted mb-3">
          The poster QR code (Venue QR page) encodes this link — it&apos;s unique to your church, so scanning it only ever
          searches your own members.
        </p>
        <p className="text-sm font-mono bg-primary-soft/40 rounded-lg px-3 py-2 break-all">{venueUrl}</p>
      </div>

      <form onSubmit={onSaveEmail} className="card p-6 flex flex-col gap-3">
        <h2 className="font-semibold text-foreground">Your account</h2>
        <p className="text-xs text-muted -mt-1">
          Used only to send you a password-reset link if you ever forget your password.
          {!emailSaved && " You don't have one on file yet — add one below."}
        </p>
        {emailError && <div className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{emailError}</div>}
        {emailSuccess && <div className="text-sm text-success bg-success-soft rounded-lg px-3 py-2">Saved.</div>}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="email" className="text-sm font-medium text-foreground">
            Email
          </label>
          <input
            id="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="input"
            placeholder="you@example.com"
          />
        </div>
        <button type="submit" disabled={emailPending} className="btn btn-primary self-start">
          {emailPending ? "Saving…" : "Save email"}
        </button>
      </form>

      <form onSubmit={onSubmit} className="card p-6 flex flex-col gap-4">
        {error && <div className="text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{error}</div>}
        {success && <div className="text-sm text-success bg-success-soft rounded-lg px-3 py-2">Saved.</div>}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="name" className="text-sm font-medium text-foreground">
            Church name
          </label>
          <input id="name" name="name" required defaultValue={church.name} className="input" />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="phone" className="text-sm font-medium text-foreground">
            Phone number <span className="text-muted font-normal">(optional)</span>
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            defaultValue={church.phone || ""}
            className="input"
            placeholder="024 123 4567"
          />
          <p className="text-xs text-muted">So Linkpii Church Management can reach your church directly if we ever need to.</p>
        </div>

        <div className="border-t border-border pt-4 flex flex-col gap-1.5">
          <label htmlFor="visitorMinServices" className="text-sm font-medium text-foreground">
            Services a visitor attends before becoming a member
          </label>
          <input
            id="visitorMinServices"
            name="visitorMinServices"
            type="number"
            min="0"
            max="52"
            step="1"
            required
            defaultValue={church.visitorMinServices ?? 4}
            className="input max-w-[10rem]"
          />
          <p className="text-xs text-muted">
            A visitor needs to attend this many different services before an usher can move them to your member list
            (visits are counted from their check-ins, matched by phone number). As church admin you can still move
            someone sooner. Enter 0 for no waiting. The usual choice is 4.
          </p>
        </div>

        <div className="border-t border-border pt-4 flex flex-col gap-2">
          <p className="text-sm font-medium text-foreground">Coverage area (premises location)</p>
          <p className="text-xs text-muted">
            A member&apos;s phone must be within the radius below of these coordinates for the venue self-check-in QR
            code to work. Leave coordinates blank to disable self-check-in until you set this.
          </p>
          <p className="text-xs text-muted">
            For the most accurate spot, open this page <strong className="text-foreground font-medium">on your phone</strong>{" "}
            while standing at the church entrance (a computer only guesses its location and can be hundreds of meters
            off — that is the most common reason people get turned away).
          </p>
          <button type="button" onClick={useMyLocation} disabled={locating} className="btn btn-secondary self-start">
            {locating ? "Getting a precise location… (up to 30 s)" : "Use my current location"}
          </button>
          {locateError && <p className="text-xs text-danger">{locateError}</p>}
          {locateNote && !locateError && <p className="text-xs text-muted">{locateNote}</p>}
          <div className="grid grid-cols-2 gap-3 mt-1">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="latitude" className="text-xs font-medium text-foreground">
                Latitude
              </label>
              <input
                id="latitude"
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                className="input"
                placeholder="5.6037"
                inputMode="decimal"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="longitude" className="text-xs font-medium text-foreground">
                Longitude
              </label>
              <input
                id="longitude"
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                className="input"
                placeholder="-0.1870"
                inputMode="decimal"
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5 mt-1">
            <label htmlFor="radiusMeters" className="text-sm font-medium text-foreground">
              Check-in radius (meters)
            </label>
            <input
              id="radiusMeters"
              name="radiusMeters"
              type="number"
              min="1"
              defaultValue={church.radiusMeters}
              className="input max-w-[10rem]"
            />
            <p className="text-xs text-muted">
              200 is a good default — covers the building and parking lot. Use 150–300 for most churches; phone GPS can
              drift 50–100 m indoors, so a very small radius will turn people away. The check also allows for how
              accurate each phone says its own reading is.
            </p>
          </div>
        </div>

        <button type="submit" disabled={pending} className="btn btn-primary self-start">
          {pending ? "Saving…" : "Save changes"}
        </button>
      </form>
    </div>
  );
}
