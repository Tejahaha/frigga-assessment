// Session state for the whole app. On load it tries the refresh cookie once (no login flash:
// pages wait for "loading" to settle). Protected pages send signed-out visitors to /login?next=...
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { appConfig } from "../../../shared/app.config.js";
import { apiRequest, onSessionChange, refreshSession, setSession, type Session, type User } from "../api/client.js";
import { navigate } from "../router.js";

type AuthState = {
  status: "loading" | "signedIn" | "signedOut";
  user: User | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
};
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthState["status"]>("loading");
  useEffect(() => {
    const stop = onSessionChange((next) => {
      setUser(next);
      setStatus(next ? "signedIn" : "signedOut");
    });
    void refreshSession();
    return stop;
  }, []);
  const value: AuthState = {
    status,
    user,
    async signIn(email, password) {
      setSession(await apiRequest<Session>(appConfig.apiRoutes.login, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }),
      }));
    },
    async signOut() {
      await apiRequest(appConfig.apiRoutes.logout, { method: "POST" }).catch(() => {});
      setSession(null);
      navigate("/");
    },
    async reload() {
      const me = await apiRequest<User>(appConfig.apiRoutes.me);
      setUser(me);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth outside AuthProvider");
  return value;
}

/** Renders children only for a signed-in user; otherwise a loading state or a redirect to login. */
export function Protected({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  useEffect(() => {
    if (status === "signedOut") navigate(`/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`, true);
  }, [status]);
  if (status !== "signedIn")
    return <main className="page-container py-16" id="main-content"><p role="status" className="muted">Loading your session…</p></main>;
  return <>{children}</>;
}
