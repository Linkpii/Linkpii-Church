"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, ApiError, getToken, setToken } from "./api";

export type AuthUser = {
  id: string;
  name: string;
  username: string;
  role: "admin" | "usher";
  churchName?: string | null;
  // True only for the handful of platform-operator accounts created via
  // `npm run seed:platform-admin` — completely separate from a church's own
  // `role: "admin"`. Routes the person to /platform instead of /admin.
  isPlatformAdmin?: boolean;
  // Where a password-reset link goes. Optional because every account that
  // existed before this field was added has none yet — null until they add
  // one from /admin/settings.
  email?: string | null;
  // True once this church's one-week free trial has passed with no
  // active paid period covering today (see middleware/billingAccess.js).
  // Checking it here (rather than only on /admin/billing) is what lets
  // AdminLayout show a persistent banner on every page — the backend
  // itself still blocks any actual write regardless of whether the
  // frontend remembers to check this first. Always false for a platform
  // admin, who has no church/subscription at all.
  billingRestricted?: boolean;
  trialEndsAt?: string | null;
};

export type SignupInput = {
  churchName: string;
  adminName: string;
  username: string;
  email: string;
  // Optional — the church's own contact number, so Linkpii Church Management can
  // reach them (e.g. about payment or support). Not required at signup;
  // can be added/changed anytime from Settings.
  phone?: string;
  password: string;
  latitude?: number | null;
  longitude?: number | null;
  radiusMeters?: number;
};

// A `status` discriminant (not a truthiness check on `error`) is what lets
// TypeScript actually narrow these unions in the pages that call them — an
// empty string is still a valid `string`, so `if (result.error)` alone
// can't prove a branch's other fields are present.
type SignupResult =
  | { status: "error"; error: string }
  | { status: "verification-required"; email: string; emailSendFailed: boolean };

type LoginResult =
  | { status: "error"; error: string }
  | { status: "ok"; user: AuthUser }
  // Correct username/password, but the account hasn't verified its email
  // yet (see routes/auth.js) — the login page offers an inline "enter your
  // code" form instead of just a dead-end error in this case.
  | { status: "verification-required"; email: string };

type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  // True when a saved sign-in exists but the server couldn't be reached to
  // confirm it (no signal, server asleep). The saved sign-in is kept — it is
  // only discarded when the server actually says it is no longer valid.
  unreachable: boolean;
  retry: () => void;
  login: (username: string, password: string) => Promise<LoginResult>;
  signup: (input: SignupInput) => Promise<SignupResult>;
  // Confirms a 6-digit signup code and — on success — signs the account in
  // directly (same as login), since by that point we already know exactly
  // who they are.
  verifySignupCode: (email: string, code: string) => Promise<{ error?: string; user?: AuthUser }>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

// The signed-in person's basic details, remembered on this device so the app
// (the check-in kiosk especially) can still open when there's no connection to
// confirm the sign-in. It only decides what the screens show — the server
// re-checks the sign-in token on every request, so this grants nothing. It is
// tied to the exact token it was saved for, never includes the email address,
// and is removed on sign-out or when the server says the token is invalid.
const CACHED_USER_KEY = "linkpii_cached_user";

function cacheUser(token: string | null, user: AuthUser | null) {
  try {
    if (!token || !user) {
      localStorage.removeItem(CACHED_USER_KEY);
      return;
    }
    const { email: _email, ...rest } = user;
    void _email;
    localStorage.setItem(CACHED_USER_KEY, JSON.stringify({ tokenTail: token.slice(-24), user: rest }));
  } catch {
    /* storage unavailable — offline start just won't be possible */
  }
}

function readCachedUser(token: string): AuthUser | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { tokenTail?: string; user?: AuthUser };
    return saved.tokenTail === token.slice(-24) && saved.user ? saved.user : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [unreachable, setUnreachable] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    api
      .get<{ user: AuthUser }>("/api/auth/me")
      .then((res) => {
        setUser(res.user);
        setUnreachable(false);
        cacheUser(token, res.user);
      })
      .catch((err) => {
        // Only throw the saved sign-in away when the server answered and said
        // it is no longer valid. A network failure (offline, flaky signal)
        // says nothing about the token, so keep it.
        if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) {
          setToken(null);
          cacheUser(null, null);
          setUser(null);
        } else {
          // Offline: carry on as the person who was signed in on this device
          // (so the check-in kiosk can open with no signal). With no saved
          // details to go on, ask them to reconnect instead.
          const cached = readCachedUser(token);
          if (cached) setUser(cached);
          else setUnreachable(true);
        }
      })
      .finally(() => setLoading(false));
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // The connection came back: confirm the sign-in with the server for real.
  useEffect(() => {
    const onOnline = () => {
      if (getToken()) setAttempt((n) => n + 1);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  const login = useCallback(async (username: string, password: string): Promise<LoginResult> => {
    try {
      const res = await api.post<{ token: string; user: AuthUser }>("/api/auth/login", {
        username,
        password,
      });
      setToken(res.token);
      setUser(res.user);
      cacheUser(res.token, res.user);
      // Return the freshly-fetched user directly (not just via state) so a
      // caller can branch on it in the same tick — `setUser` above won't be
      // reflected in `user` from this closure until the next render.
      return { status: "ok", user: res.user };
    } catch (err) {
      if (err instanceof ApiError) {
        const data = err.data as { requiresVerification?: boolean; email?: string } | undefined;
        if (data?.requiresVerification && data.email) {
          return { status: "verification-required", email: data.email };
        }
        return { status: "error", error: err.message };
      }
      return { status: "error", error: "Couldn't sign in — try again." };
    }
  }, []);

  const signup = useCallback(async (input: SignupInput): Promise<SignupResult> => {
    try {
      const res = await api.post<{ requiresVerification: true; email: string; emailSendFailed: boolean }>(
        "/api/churches/signup",
        input
      );
      // No token yet — the account exists but can't sign in until its
      // email is verified (see routes/churches.js and routes/auth.js).
      return { status: "verification-required", email: res.email, emailSendFailed: res.emailSendFailed };
    } catch (err) {
      return {
        status: "error",
        error: err instanceof ApiError ? err.message : "Couldn't create your church account — try again.",
      };
    }
  }, []);

  const verifySignupCode = useCallback(async (email: string, code: string) => {
    try {
      const res = await api.post<{ token: string; user: AuthUser }>("/api/churches/verify-signup-code", {
        email,
        code,
      });
      setToken(res.token);
      setUser(res.user);
      cacheUser(res.token, res.user);
      return { user: res.user };
    } catch (err) {
      return { error: err instanceof ApiError ? err.message : "Couldn't verify that code — try again." };
    }
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    cacheUser(null, null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, unreachable, retry, login, signup, verifySignupCode, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
