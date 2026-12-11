// Account settings: verification, password, sessions, Google connections, deletion.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, CircleCheck, KeyRound, Link2, LogOut, MailCheck, TriangleAlert } from "lucide-react";
import { Button } from "../components/arc/button/button.js";
import { ApiError, apiRequest, setSession, type Session } from "../api/client.js";
import { useAuth } from "../auth/AuthContext.js";
import { navigate } from "../router.js";
import { Field } from "./AuthPages.js";
import BrandIcon, { type Brand } from "../BrandIcon.js";
import { appConfig } from "../../../shared/app.config.js";
import { changePasswordSchema, firstIssue } from "../../../shared/schemas.js";
import { disconnectGmail, getGmailStatus, type GmailStatus } from "../features/checks/gmail.js";
import { getGoogleStatus, type GoogleStatus } from "../features/import/api.js";

const r = appConfig.apiRoutes;
const post = <T,>(path: string, body: object = {}) =>
  apiRequest<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

type Area = "verify" | "password" | "google" | "sessions" | "delete";
type Feedback = { area: Area; kind: "pending" | "success" | "error"; message: string };

export default function AccountPage() {
  const { user } = useAuth();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const [gmail, setGmail] = useState<GmailStatus | null>(null);
  const [connectionErrors, setConnectionErrors] = useState({ sheets: false, gmail: false });
  const [connectionRequest, setConnectionRequest] = useState(0);
  const pending = useRef<Area | null>(null);
  const busy = feedback?.kind === "pending";
  const heading = useRef<HTMLHeadingElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const restoreDeleteFocus = useRef(false);
  useEffect(() => {
    const deepLink = location.hash === "#verify-title" ? document.getElementById("verify-title") : null;
    (deepLink ?? heading.current)?.focus();
  }, []);
  useLayoutEffect(() => {
    if (confirmDelete) cancelDelete.current?.focus();
    else if (restoreDeleteFocus.current) {
      restoreDeleteFocus.current = false;
      deleteTrigger.current?.focus();
    }
  }, [confirmDelete]);

  function dismissDelete() {
    if (busy) return;
    restoreDeleteFocus.current = true;
    setDeletePassword("");
    setConfirmDelete(false);
  }

  useEffect(() => {
    let active = true;
    void getGoogleStatus().then((result) => { if (active) setGoogle(result); })
      .catch(() => { if (active) setConnectionErrors((errors) => ({ ...errors, sheets: true })); });
    void getGmailStatus().then((result) => { if (active) setGmail(result); })
      .catch(() => { if (active) setConnectionErrors((errors) => ({ ...errors, gmail: true })); });
    return () => { active = false; };
  }, [connectionRequest]);
  if (!user) return null;

  async function act(area: Area, message: string, action: () => Promise<string | void>) {
    if (pending.current) return;
    pending.current = area;
    setFeedback({ area, kind: "pending", message });
    try {
      const outcome = await action();
      setFeedback(outcome ? { area, kind: "success", message: outcome } : null);
    } catch (e) {
      setFeedback({ area, kind: "error", message: e instanceof ApiError ? e.message : "Something went wrong. Try again." });
    } finally {
      pending.current = null;
    }
  }
  const status = (area: Area) => feedback?.area === area && (
    feedback.kind === "error" ? <p className="error" role="alert">{feedback.message}</p>
      : <p className="account-status" role="status">{feedback.message}</p>
  );
  const passwordProblem = next ? firstIssue(changePasswordSchema.safeParse({ currentPassword: current || "x", newPassword: next }), "newPassword") : "";

  const signIn = [user.hasPassword && "Password", user.googleLinked && "Google"].filter(Boolean).join(" and ") || "Google";
  const sheets = google ? (google.configured ? (google.connected ? "Connected" : "Not connected") : "Not set up on this server") : connectionErrors.sheets ? "Status unavailable" : "Checking…";
  const mail = gmail ? (gmail.enabled ? gmail.sender ?? "Not connected" : "Off on this server") : connectionErrors.gmail ? "Status unavailable" : "Checking…";

  return (
    <main className="app-page page-container account-page" id="main-content">
      <header className="account-head">
        <h1 ref={heading} tabIndex={-1}>Account</h1>
        <p className="muted">Sign-in, connections and your data.</p>
      </header>

        <aside className="app-card account-profile" aria-label="Profile">
          <span className="avatar" aria-hidden="true">{user.email[0]?.toUpperCase()}</span>
          <div className="account-identity">
            <p className="account-email">{user.email}</p>
            <div className="account-identity-details">
              <span className={`badge ${user.emailVerified ? "ok" : "warn"}`}>
                {user.emailVerified && <CircleCheck size={13} aria-hidden="true" />}
                {user.emailVerified ? "Email verified" : "Email not verified"}
              </span>
              <span className="muted">Sign-in · {signIn}</span>
            </div>
          </div>
          <a className="account-checker-link" href="/check">Open checker<ArrowRight size={16} aria-hidden="true" /></a>
        </aside>

        <div className="account-sections">
          {!user.emailVerified && <Section id="verify" icon={<MailCheck size={16} />} title="Verify your email"
            text="Verification enables sending through connected Google services.">
            <Button variant="secondary" aria-disabled={busy} onClick={() => act("verify", "Sending the verification link…", async () => (await post<{ message: string }>(r.resendVerification)).message)}>Resend verification link</Button>
            {status("verify")}
          </Section>}

          {user.hasPassword && (
            <Section id="password" icon={<KeyRound size={16} />} title="Change password" text="Other devices are signed out when it changes.">
              <form className="grid gap-4" noValidate onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (pending.current) return;
                const problem = firstIssue(changePasswordSchema.safeParse({ currentPassword: current, newPassword: next }));
                if (problem) {
                  setFeedback({ area: "password", kind: "error", message: problem });
                  e.currentTarget.querySelector<HTMLInputElement>(current ? "#field-new-password" : "#field-current-password")?.focus();
                  return;
                }
                void act("password", "Changing password…", async () => {
                  setSession(await post<Session>(r.changePassword, { currentPassword: current, newPassword: next }));
                  setCurrent("");
                  setNext("");
                  return "Password changed. Other devices were signed out.";
                });
              }}>
                <div className="account-fields">
                  <Field label="Current password" name="current-password" type="password" autoComplete="current-password" value={current} onChange={setCurrent} />
                  <Field label="New password" name="new-password" type="password" autoComplete="new-password" value={next} onChange={setNext} error={passwordProblem || undefined} />
                </div>
                <Button type="submit" variant="secondary" aria-disabled={busy}>Change password</Button>
              </form>
              {status("password")}
            </Section>
          )}

          <Section id="google" icon={<Link2 size={16} />} title="Google connections" text="Used to create Google Sheets and send email from your address.">
            <ul className="connections">
              <Connection brand="sheets" name="Google Sheets" status={sheets} connected={!!google?.connected}>
                {google?.connected && <Button variant="ghost" size="sm" aria-disabled={busy} onClick={() => act("google", "Disconnecting Google Sheets…", async () => {
                  await post(r.googleDisconnect);
                  setGoogle({ configured: true, connected: false });
                  return "Google Sheets disconnected.";
                })} aria-label="Disconnect Google Sheets">Disconnect</Button>}
              </Connection>
              <Connection brand="gmail" name="Gmail" status={mail} connected={!!gmail?.sender}>
                {gmail?.sender && <Button variant="ghost" size="sm" aria-disabled={busy} onClick={() => act("google", "Disconnecting Gmail…", async () => {
                  const result = await disconnectGmail();
                  setGmail({ enabled: true, sender: null });
                  return result.revoked ? "Gmail disconnected." : "Gmail disconnected here. Review access in your Google account to finish revoking permission.";
                })} aria-label="Disconnect Gmail">Disconnect</Button>}
              </Connection>
            </ul>
            {(connectionErrors.sheets || connectionErrors.gmail) && <Button variant="secondary" aria-disabled={busy} onClick={() => {
              setConnectionErrors({ sheets: false, gmail: false });
              setConnectionRequest((request) => request + 1);
            }}>Retry connection status</Button>}
            {status("google")}
          </Section>

          <Section id="sessions" icon={<LogOut size={16} />} title="Sessions" text="Signs out this browser and every other device.">
            <Button variant="secondary" aria-disabled={busy} onClick={() => act("sessions", "Signing out everywhere…", async () => {
              await post(r.logoutAll);
              setSession(null);
              navigate("/login");
            })}>Sign out everywhere</Button>
            {status("sessions")}
          </Section>

          <Section id="delete" icon={<TriangleAlert size={16} />} title="Delete account" danger
            text="Removes your account, check history, sessions and Google connections. This cannot be undone.">
            {!confirmDelete ? <Button ref={deleteTrigger} variant="danger" onClick={() => setConfirmDelete(true)}>Delete account…</Button> : (
              <form aria-label="Confirm account deletion" className="grid gap-4" onKeyDown={(event) => {
                if (event.key === "Escape") dismissDelete();
              }} onSubmit={(e) => {
                e.preventDefault();
                if (user.hasPassword && !deletePassword) return;
                void act("delete", "Deleting your account…", async () => {
                  await post(r.deleteAccount, user.hasPassword ? { password: deletePassword } : {});
                  setSession(null);
                  navigate("/");
                });
              }}>
                {user.hasPassword && <Field label="Password" name="delete-password" type="password" autoComplete="current-password" value={deletePassword} onChange={setDeletePassword} />}
                <div className="flex flex-wrap gap-2">
                  <Button ref={cancelDelete} type="button" variant="secondary" aria-disabled={busy} onClick={dismissDelete}>Cancel</Button>
                  <Button type="submit" variant="danger" disabled={user.hasPassword && !deletePassword} aria-disabled={busy}>Delete permanently</Button>
                </div>
              </form>
            )}
            {status("delete")}
          </Section>
        </div>
    </main>
  );
}

/** One settings card: icon, title, one line of explanation, then its controls. */
function Section({ id, icon, title, text, danger = false, children }: { id: string; icon: ReactNode; title: string; text: string; danger?: boolean; children?: ReactNode }) {
  return (
    <section className={`app-card account-section${danger ? " danger" : ""}`} data-section={id} aria-labelledby={`${id}-title`}>
      <div className="card-head">
        <span className="card-icon" aria-hidden="true">{icon}</span>
        <div>
          <h2 id={`${id}-title`} tabIndex={-1}>{title}</h2>
          <p>{text}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

/** A connected service: logo, name, status (green when connected) and its disconnect button. */
function Connection({ brand, name, status, connected, children }: { brand: Brand; name: string; status: string; connected: boolean; children?: ReactNode }) {
  return (
    <li>
      <span className="connection-logo"><BrandIcon brand={brand} /></span>
      <span className="connection-name">{name}<small className={connected ? "on" : undefined}>{status}</small></span>
      {children}
    </li>
  );
}
