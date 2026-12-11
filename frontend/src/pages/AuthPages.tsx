// Signup, login, verify-email, forgot-password and reset-password. Inline validation uses the same
// Zod schemas the server enforces (shared/schemas.ts); the server's answer is still the final word.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, Eye, EyeOff, FileCheck2, MailCheck, ShieldCheck } from "lucide-react";
import type { z } from "zod";
import { Button } from "../components/arc/button/button.js";
import BrandIcon from "../BrandIcon.js";
import BrandFibers from "../components/BrandFibers.js";
import { ApiError, apiRequest } from "../api/client.js";
import { useAuth } from "../auth/AuthContext.js";
import { navigate, safeNext } from "../router.js";
import { appConfig } from "../../../shared/app.config.js";
import { emailOnlySchema, loginSchema, resetPasswordSchema, signupSchema, tokenSchema } from "../../../shared/schemas.js";

const r = appConfig.apiRoutes;
type Errors = Record<string, string>;

/** Field errors from a schema, keyed by field name. */
function fieldErrors(schema: z.ZodType, values: object): Errors {
  const parsed = schema.safeParse(values);
  if (parsed.success) return {};
  return Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]).reverse());
}
const post = <T,>(path: string, body: object) =>
  apiRequest<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** What the product does, beside the sign-in and signup forms on wide screens. */
function Pitch() {
  return (
    <aside className="auth-pitch" aria-label="What CSV Preflight does">
      <h2>Catch bad rows before they reach your spreadsheet.</h2>
      <p>Review what needs attention and choose which version of the CSV to take with you.</p>
    </aside>
  );
}

export function AuthCard({ title, intro, pitch = false, children }: {
  title: string; intro?: ReactNode; pitch?: boolean; children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [title]);
  const card = (
    <main className={`app-page page-container auth-page${pitch ? " with-pitch" : ""}`} id="main-content">
      <section className="app-card auth-card" aria-labelledby="auth-title">
        <header className="auth-head">
          <span className="auth-mark" aria-hidden="true"><FileCheck2 size={20} strokeWidth={1.75} /></span>
          <h1 id="auth-title" ref={heading} tabIndex={-1}>{title}</h1>
          {intro && <p className="muted">{intro}</p>}
        </header>
        {children}
        {pitch && <p className="auth-privacy"><ShieldCheck size={15} aria-hidden="true" />History saves counts. Your working copy stays in this tab.</p>}
      </section>
      {pitch && <Pitch />}
    </main>
  );
  if (!pitch) return card;
  // Sign-in and signup sit on the landing hero's fibers, so the first step after the landing page feels continuous.
  return (
    <div className="auth-stage">
      <div className="auth-fibers" aria-hidden="true"><BrandFibers /></div>
      {card}
    </div>
  );
}

/** A big icon, a short message and the next step: used after signup, verification and reset. */
function Done({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="auth-done" role="status">
      <span className="auth-done-icon" aria-hidden="true">{icon}</span>
      {children}
    </div>
  );
}

/** "Continue with Google" when the server has Google sign-in configured; Google creates the account if needed. */
function GoogleButton({ onError }: { onError: (message: string) => void }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    apiRequest<{ googleLogin: boolean }>(r.clientConfig).then((c) => setEnabled(c.googleLogin)).catch(() => {});
  }, []);
  if (!enabled) return null;
  async function start() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      location.assign((await post<{ url: string }>(r.googleLogin, {})).url);
    } catch (e) {
      onError(e instanceof ApiError ? e.message : "Google sign-in could not start.");
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <Button variant="secondary" className="google-button" loading={busy} onClick={() => void start()}><BrandIcon brand="google" />Continue with Google</Button>
      <p className="divider" aria-hidden="true">or use email</p>
    </>
  );
}

export function Field({ label, name, type = "text", value, onChange, onBlur, error, hint, autoComplete, aside, readOnly }: {
  label: string; name: string; type?: string; value: string; onChange: (value: string) => void; onBlur?: () => void;
  error?: string; hint?: ReactNode; autoComplete?: string; aside?: ReactNode; readOnly?: boolean;
}) {
  const [shown, setShown] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const selection = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    if (selection.current) input.current?.setSelectionRange(...selection.current);
    selection.current = null;
  }, [shown]);
  const password = type === "password";
  const id = `field-${name}`;
  const described = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="field">
      <div className="field-label">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      <div className="field-control">
        <input ref={input} id={id} name={name} type={password && shown ? "text" : type} value={value} autoComplete={autoComplete} readOnly={readOnly}
          aria-invalid={!!error} aria-describedby={described}
          onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
        {password && (
          <button type="button" className="reveal" aria-label={shown ? "Hide password" : "Show password"} data-shown={shown}
            onClick={() => {
              if (input.current?.selectionStart != null && input.current.selectionEnd != null)
                selection.current = [input.current.selectionStart, input.current.selectionEnd];
              setShown(!shown);
            }}>
            <Eye size={16} aria-hidden="true" /><EyeOff size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      <span className="field-help">
        {error ? <span id={`${id}-error`} className="error-text">{error}</span>
          : hint && <span id={`${id}-hint`} className="field-hint">{hint}</span>}
      </span>
    </div>
  );
}

function Status({ error, notice }: { error: string; notice?: string }) {
  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
    </>
  );
}

function useForm<T extends Record<string, string>>(schema: z.ZodType, initial: T) {
  const [values, setValues] = useState(initial);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const focusInvalid = useRef<HTMLElement | null>(null);
  const [error, setError] = useState("");
  const errors = fieldErrors(schema, values);
  useEffect(() => {
    focusInvalid.current?.focus();
    focusInvalid.current = null;
  });
  const shown = (name: string) => (touched[name] ? errors[name] : undefined);
  const field = (name: keyof T & string) => ({
    name, value: values[name], error: shown(name),
    onChange: (value: string) => setValues((previous) => ({ ...previous, [name]: value })),
    onBlur: () => setTouched((previous) => ({ ...previous, [name]: true })),
  });
  async function submit(event: FormEvent, action: () => Promise<void>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget as HTMLFormElement;
    focusInvalid.current = Array.from(form.elements).find(
      (element): element is HTMLInputElement => element instanceof HTMLInputElement && !!errors[element.name],
    ) ?? null;
    setTouched(Object.fromEntries(Object.keys(values).map((key) => [key, true])));
    if (Object.keys(errors).length) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { values, field, submit, busy, error, setError };
}

export function LoginPage() {
  const params = new URLSearchParams(location.search);
  const { signIn, status } = useAuth();
  const form = useForm(loginSchema, { email: params.get("email") ?? "", password: "" });
  const next = safeNext(params.get("next"));
  useEffect(() => {
    if (status === "signedIn") navigate(next, true);
  }, [status, next]);
  const googleFailed = params.get("error") === "google" ? "Google sign-in did not complete. Try again or use your password." : "";
  return (
    <AuthCard pitch title="Sign in" intro="Welcome back. Your checks and Google connections are waiting.">
      <GoogleButton onError={form.setError} />
      <form className="grid gap-4" noValidate onSubmit={(e) => form.submit(e, () => signIn(form.values.email, form.values.password))}>
        <Field label="Email" type="email" autoComplete="email" {...form.field("email")} />
        <Field label="Password" type="password" autoComplete="current-password" {...form.field("password")}
          aside={<a className="field-link" href="/forgot-password">Forgot password?</a>} />
        <Status error={form.error || googleFailed} />
        <Button type="submit" size="lg" loading={form.busy}>Sign in</Button>
      </form>
      <p className="auth-switch">New to CSV Preflight? <a href="/signup">Create an account</a></p>
    </AuthCard>
  );
}

export function SignupPage() {
  const form = useForm(signupSchema, { email: "", password: "" });
  const [sentTo, setSentTo] = useState("");
  const min = appConfig.auth.passwordMinLength;
  const long = form.values.password.length >= min;
  if (sentTo) {
    const login = `/login?email=${encodeURIComponent(sentTo)}`;
    return (
      <AuthCard pitch title="Check your inbox">
        <Done icon={<MailCheck size={22} />}>
          <p>We sent a verification link to <strong>{sentTo}</strong>.</p>
          <p className="muted">You can sign in and check files now. Importing to Google Sheets and emailing need a verified address.</p>
        </Done>
        <Button size="lg" onClick={() => navigate(login)}>Continue to sign in</Button>
        <p className="auth-switch">Wrong address? <a href="/signup" onClick={(e) => { e.preventDefault(); setSentTo(""); }}>Start again</a></p>
      </AuthCard>
    );
  }
  return (
    <AuthCard pitch title="Create an account" intro="Free. Check a file in under a minute.">
      <GoogleButton onError={form.setError} />
      <form className="grid gap-4" noValidate onSubmit={(e) => form.submit(e, async () => {
        await post(r.signup, form.values);
        setSentTo(form.values.email.trim());
      })}>
        <Field label="Email" type="email" autoComplete="email" {...form.field("email")} />
        <Field label="Password" type="password" autoComplete="new-password" {...form.field("password")}
          hint={<span className={long ? "met" : undefined}>{long && <Check size={13} aria-hidden="true" />}At least {min} characters. Common passwords are refused.</span>} />
        <Status error={form.error} />
        <Button type="submit" size="lg" loading={form.busy}>Create account</Button>
      </form>
      <p className="auth-switch">Already registered? <a href="/login">Sign in</a></p>
    </AuthCard>
  );
}

export function VerifyEmailPage() {
  const token = new URLSearchParams(location.search).get("token") ?? "";
  const [state, setState] = useState<"working" | "done" | "failed">("working");
  const [message, setMessage] = useState("");
  const { status, reload } = useAuth();
  const sent = useRef(false);
  const reloaded = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    if (!tokenSchema.safeParse({ token }).success) {
      setState("failed");
      setMessage("This verification link is invalid or has expired.");
      return;
    }
    post(r.verifyEmail, { token }).then(() => setState("done"), (e) => {
      setState("failed");
      setMessage(e instanceof ApiError ? e.message : "The link could not be checked.");
    });
  }, [token]);
  useEffect(() => {
    if (state === "done" && status === "signedIn" && !reloaded.current) {
      reloaded.current = true;
      void reload().catch(() => {});
    }
  }, [state, status, reload]);
  return (
    <AuthCard title={state === "done" ? "Email verified" : "Verify your email"}>
      {state === "working" && <p role="status">Checking your link…</p>}
      {state === "done" && (
        <>
          <Done icon={<Check size={22} />}><p>You can now use the Google services configured for your account.</p></Done>
          <Button size="lg" onClick={() => navigate(status === "signedIn" ? "/check" : "/login")}>{status === "signedIn" ? "Continue to the checker" : "Continue to sign in"}</Button>
        </>
      )}
      {state === "failed" && (
        <>
          <Status error={message} />
          <a className="recovery-link" href="/account#verify-title">{status === "signedIn" ? "Request a new verification link" : "Sign in to request a new link"}</a>
        </>
      )}
    </AuthCard>
  );
}

export function ForgotPasswordPage() {
  const form = useForm(emailOnlySchema, { email: "" });
  const [notice, setNotice] = useState("");
  return (
    <AuthCard title="Reset your password" intro="We will email a link that works once and expires in 30 minutes.">
      <form className="grid gap-4" noValidate onSubmit={(e) => {
        if (notice) return e.preventDefault();
        void form.submit(e, async () => setNotice((await post<{ message: string }>(r.forgotPassword, form.values)).message));
      }}>
        <Field label="Email" type="email" autoComplete="email" readOnly={!!notice || form.busy} {...form.field("email")} />
        <Status error={form.error} notice={notice} />
        <Button type="submit" size="lg" loading={form.busy} aria-disabled={!!notice}>Send reset link</Button>
      </form>
      <p className="auth-switch"><a href="/login">Back to sign in</a></p>
    </AuthCard>
  );
}

export function ResetPasswordPage() {
  const token = new URLSearchParams(location.search).get("token") ?? "";
  const form = useForm(resetPasswordSchema, { token, password: "" });
  const [done, setDone] = useState(false);
  const [invalid, setInvalid] = useState(() => !tokenSchema.safeParse({ token }).success);
  const min = appConfig.auth.passwordMinLength;
  return (
    <AuthCard title={done ? "Password changed" : invalid ? "Reset link unavailable" : "Choose a new password"} intro={!done && !invalid ? "Every signed-in device will be signed out." : undefined}>
      {done ? (
        <>
          <Done icon={<Check size={22} />}><p>Password changed. Sign in with the new one.</p></Done>
          <Button size="lg" onClick={() => navigate("/login")}>Continue to sign in</Button>
        </>
      ) : invalid ? (
        <>
          <Status error="This reset link is invalid or has expired." />
          <a className="recovery-link" href="/forgot-password">Request a new reset link</a>
        </>
      ) : (
        <form className="grid gap-4" noValidate onSubmit={(e) => form.submit(e, async () => {
          try {
            await post(r.resetPassword, form.values);
            setDone(true);
          } catch (error) {
            if (!(error instanceof ApiError) || error.code !== "INVALID_TOKEN") throw error;
            setInvalid(true);
          }
        })}>
          <Field label="New password" type="password" autoComplete="new-password" hint={`At least ${min} characters.`} {...form.field("password")} />
          <Status error={form.error} />
          <Button type="submit" size="lg" loading={form.busy}>Save password</Button>
        </form>
      )}
    </AuthCard>
  );
}

export function AuthPages({ path }: { path: string }) {
  if (path === "/signup") return <SignupPage />;
  if (path === "/verify-email") return <VerifyEmailPage />;
  if (path === "/forgot-password") return <ForgotPasswordPage />;
  if (path === "/reset-password") return <ResetPasswordPage />;
  return <LoginPage />;
}
