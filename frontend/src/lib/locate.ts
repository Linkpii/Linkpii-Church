// Gets the best GPS fix the phone can give within a short wait, instead of
// trusting the very first reading. A phone's first fix (especially indoors, or
// right after opening a page) is often a rough Wi-Fi/cell guess that can be
// hundreds of meters off; the real GPS fix usually arrives a few seconds
// later. So: ask for a quick coarse fix AND start high-accuracy tracking, keep
// whichever reading is the most accurate, and stop as soon as one is good
// enough (or the wait runs out).

export type Fix = { lat: number; lng: number; accuracy: number };

export type LocateFailure = "denied" | "unsupported" | "unavailable";

export type LocateOptions = {
  // Stop right away once a fix is this precise (meters).
  goodEnoughM?: number;
  // After this long, stop with the best fix so far if it is decent...
  settleMs?: number;
  // ...and if it is not decent yet, keep trying until this long, then give up
  // with whatever best fix we have (or fail if there was none).
  hardTimeoutMs?: number;
  // Called each time a more accurate fix arrives (to show progress).
  onProgress?: (best: Fix) => void;
};

export function locate(opts: LocateOptions = {}): { result: Promise<Fix>; cancel: () => void } {
  const goodEnoughM = opts.goodEnoughM ?? 40;
  const settleMs = opts.settleMs ?? 12000;
  const decentM = 100;
  const hardTimeoutMs = opts.hardTimeoutMs ?? 25000;

  let cancel = () => {};
  const result = new Promise<Fix>((resolve, reject) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      reject(new LocateError("unsupported"));
      return;
    }
    let best: Fix | null = null;
    let done = false;
    let watchId: number | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;

    const stop = () => {
      done = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (settleTimer) clearTimeout(settleTimer);
      if (hardTimer) clearTimeout(hardTimer);
    };
    const finish = () => {
      if (done) return;
      stop();
      if (best) resolve(best);
      else reject(new LocateError("unavailable"));
    };
    const fail = (why: LocateFailure) => {
      if (done) return;
      stop();
      reject(new LocateError(why));
    };
    cancel = () => {
      if (!done) stop();
    };

    const consider = (pos: GeolocationPosition) => {
      if (done) return;
      const fix: Fix = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 9999,
      };
      if (!best || fix.accuracy < best.accuracy) {
        best = fix;
        opts.onProgress?.(fix);
      }
      if (fix.accuracy <= goodEnoughM) finish();
    };
    const onError = (err: GeolocationPositionError) => {
      // Permission refused is final; anything else (timeout, no signal yet)
      // may still be fixed by a later reading, so keep waiting.
      if (err.code === 1) fail("denied");
    };

    // A quick coarse answer first (often within a second or two)...
    navigator.geolocation.getCurrentPosition(consider, onError, {
      enableHighAccuracy: false,
      timeout: 10000,
      // Never a remembered position: on "Try again" it would just repeat the
      // reading that failed.
      maximumAge: 0,
    });
    // ...while the real GPS fix settles.
    watchId = navigator.geolocation.watchPosition(consider, onError, {
      enableHighAccuracy: true,
      timeout: 20000,
      maximumAge: 0,
    });

    settleTimer = setTimeout(() => {
      if (best && best.accuracy <= decentM) finish();
    }, settleMs);
    hardTimer = setTimeout(finish, hardTimeoutMs);
  });
  return { result, cancel: () => cancel() };
}

export class LocateError extends Error {
  why: LocateFailure;
  constructor(why: LocateFailure) {
    super(why);
    this.why = why;
  }
}
