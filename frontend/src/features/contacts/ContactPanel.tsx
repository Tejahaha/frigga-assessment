import { gmailPolicy } from "./gmail.policy.js";
import { apiRoutes } from "../../shared/api/routes.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RowContacts } from "./contact.js";

import { Check, Copy, Phone, X } from "lucide-react";
import { Button } from "../../shared/ui/arc/button/button.js";
import BrandIcon from "../../shared/branding/BrandIcon.js";
import { ApiError, openConsent } from "../../shared/api/client.js";
import { disconnectGmail, getGmailStatus, sendGmail, type GmailStatus } from "./api.js";

export type ContactSelection = RowContacts & { record: number; issues: string[] };

export default function ContactPanel({ contact, emailVerified, onClose }: { contact: ContactSelection; emailVerified: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [recipient, setRecipient] = useState(contact.emails[0] ?? "");
  const [phone, setPhone] = useState(contact.phones[0] ?? "");
  const [subject, setSubject] = useState(`AnyCSV: Record ${contact.record}`);
  const [body, setBody] = useState(() => [
    "Hi,",
    "",
    `Could you review record ${contact.record} in the CSV?`,
    ...contact.issues.map((issue) => `- ${issue}`),
    "",
    "Thank you",
  ].join("\n"));
  const originalDraft = useRef({ recipient, subject, body });
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [gmail, setGmail] = useState<GmailStatus | null>(null);
  const [busy, setBusy] = useState<"connect" | "send" | "disconnect" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [delivery, setDelivery] = useState<"sent" | "unknown" | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);
  const copyRequest = useRef(0);
  const confirmCancel = useRef<HTMLButtonElement>(null);
  const sendTrigger = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const restoreSendFocus = useRef(false);
  // One Idempotency-Key per draft: a retry after a lost response cannot send twice.
  const sendKey = useRef(crypto.randomUUID());
  const pending = useRef(false);
  const closeConnect = useRef<(() => void) | null>(null);

  function canClose() {
    if (busy === "send") return false;
    const edited = originalDraft.current.recipient !== recipient || originalDraft.current.subject !== subject || originalDraft.current.body !== body;
    return !edited || delivery === "sent" || window.confirm("Close this contact? This tab holds your draft.");
  }

  useEffect(() => {
    dialog.current?.showModal();
    return () => {
      closeConnect.current?.();
      copyRequest.current++;
      window.clearTimeout(copyTimer.current);
    };
  }, []);
  useLayoutEffect(() => {
    if (confirm) confirmCancel.current?.focus();
    else if (restoreSendFocus.current) {
      restoreSendFocus.current = false;
      (sendTrigger.current && !sendTrigger.current.disabled ? sendTrigger.current : status.current)?.focus();
    }
  }, [confirm]);

  useEffect(() => {
    if (!contact.emails.length) return;
    let mounted = true;
    getGmailStatus().then((status) => {
      if (mounted) setGmail(status);
    }).catch(() => {
      if (mounted) setGmail({ enabled: false, sender: null });
    });
    return () => { mounted = false; };
  }, [contact.emails.length]);

  async function copyPhone() {
    const request = ++copyRequest.current;
    window.clearTimeout(copyTimer.current);
    setError("");
    setNotice("");
    try {
      await navigator.clipboard.writeText(phone);
      if (request !== copyRequest.current) return;
      setCopied(true);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      if (request !== copyRequest.current) return;
      setCopied(false);
      setError("Could not copy the number. Select it and copy it manually.");
    }
  }

  function openGmail() {
    setError("");
    setNotice("");
    const url = new URL("https://mail.google.com/mail/");
    url.search = new URLSearchParams({ view: "cm", fs: "1", to: recipient, su: subject, body }).toString();
    if (url.href.length > gmailPolicy.composeUrlLength) {
      setError("This draft is too long to open as a Gmail link. Shorten it or copy the text into Gmail.");
      return;
    }
    // Open during the user gesture, then sever access to this tab before navigating.
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      setError("Gmail could not open. Allow pop-ups for this site and try again. Your draft is still here.");
      return;
    }
    popup.opener = null;
    popup.location.replace(url.href);
    setNotice("Draft opened in Gmail. Review and send it there.");
  }

  function connect() {
    if (!emailVerified || pending.current) return;
    setError("");
    setNotice("");
    const popup = window.open("about:blank", "preflight-gmail", "popup,width=520,height=680");
    if (!popup) {
      setError("Gmail sign-in could not open. Allow pop-ups and try again.");
      return;
    }
    pending.current = true;
    setBusy("connect");
    const channel = new BroadcastChannel("preflight-gmail");
    let finished = false;
    let closedAt = 0;
    const watcher = window.setInterval(() => {
      if (popup.closed) {
        closedAt ||= Date.now();
        if (Date.now() - closedAt > 500) finish("canceled");
      }
    }, 250);
    function finish(outcome: string, quiet = false) {
      if (finished) return;
      finished = true;
      channel.close();
      clearInterval(watcher);
      closeConnect.current = null;
      popup?.close();
      if (quiet) return;
      pending.current = false;
      setBusy(null);
      if (outcome === "connected") {
        void getGmailStatus().then(setGmail).catch(() => setError("Gmail status could not be loaded."));
      } else if (outcome === "canceled") setNotice("Gmail sign-in canceled.");
      else setError("Gmail sign-in did not complete.");
    }
    closeConnect.current = () => finish("canceled", true);
    channel.onmessage = (event) => finish(event.data);
    openConsent(apiRoutes.gmailAuthorize, popup).catch((e) => {
      finish("failed", true);
      pending.current = false;
      setBusy(null);
      setError(e instanceof ApiError ? e.message : "Gmail sign-in could not start.");
    });
  }

  async function send() {
    if (!emailVerified || !gmail?.sender || pending.current || delivery || !body.trim()) return;
    pending.current = true;
    setBusy("send");
    setError("");
    setNotice("");
    try {
      const receipt = await sendGmail({ sender: gmail.sender, to: recipient, subject, body }, sendKey.current);
      if (!receipt.messageId) throw new Error("Missing message ID");
      setDelivery("sent");
      setNotice("Sent");
    } catch (e) {
      if (!(e instanceof ApiError) || e.code === "DELIVERY_UNKNOWN") {
        setDelivery("unknown");
        setError("Delivery status unknown. Check Gmail Sent before sending again.");
      } else {
        if (e.status === 401) setGmail({ enabled: true, sender: null });
        // A definite failure: the next attempt is a new request with a new key.
        sendKey.current = crypto.randomUUID();
        setError(e.message);
      }
    } finally {
      pending.current = false;
      setBusy(null);
      restoreSendFocus.current = true;
      setConfirm(false);
    }
  }

  async function disconnect() {
    if (pending.current) return;
    pending.current = true;
    setBusy("disconnect");
    setNotice("");
    setError("");
    try {
      const result = await disconnectGmail();
      setGmail({ enabled: true, sender: null });
      setNotice(result.revoked ? "Gmail disconnected." : "Gmail disconnected here. Check Google account access to finish revoking permission.");
    } catch {
      setError("Gmail could not be disconnected. Try again.");
    } finally {
      pending.current = false;
      setBusy(null);
    }
  }

  return (
    <dialog ref={dialog} className="confirm-dialog contact-dialog" aria-labelledby="contact-title" onClose={onClose} onCancel={(event) => {
      if (confirm || !canClose()) event.preventDefault();
      if (confirm && busy !== "send") {
        restoreSendFocus.current = true;
        setConfirm(false);
      }
    }}>
      <div className="contact-head">
        <h3 id="contact-title">Contact for record {contact.record}</h3>
        <Button type="button" variant="ghost" aria-label="Close" aria-disabled={busy === "send"} onClick={() => {
          if (canClose()) dialog.current?.close();
        }}><X size={18} aria-hidden="true" /></Button>
      </div>
      <div className="contact-body">
      {contact.phones.length > 0 && (
        <section aria-label="Phone contact" className="grid gap-2 border-t border-app-border pt-3">
          <label className="grid gap-1 text-sm">
            Phone number
            <select value={phone} onChange={(e) => {
              copyRequest.current++;
              window.clearTimeout(copyTimer.current);
              setCopied(false);
              setPhone(e.target.value);
              setNotice("");
              setError("");
            }}>
              {contact.phones.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <a href={`tel:${phone}`} className="inline-flex items-center gap-1 underline"><Phone size={15} aria-hidden="true" />Call {phone}</a>
            <Button type="button" variant="secondary" aria-label="Copy number" className="copy-number" onClick={() => void copyPhone()}>
              <span className="copy-number-inline" data-copied={copied}>
                <span className="copy-glyph" aria-hidden="true"><Copy size={16} /><Check size={16} /></span>
                <span>{copied ? "Copied" : "Copy number"}</span>
              </span>
            </Button>
            <span className="sr-only" role="status">{copied ? "Phone number copied" : ""}</span>
          </div>
        </section>
      )}
      {contact.emails.length > 0 && (
        <section aria-label="Email draft" className="mt-4 grid gap-3 border-t border-app-border pt-3">
          <fieldset disabled={confirm || busy === "send"} className="grid min-w-0 gap-3">
          <label className="grid gap-1 text-sm">
            Recipient
            <select className="max-w-full" value={recipient} onChange={(e) => setRecipient(e.target.value)}>
              {contact.emails.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Subject
            <input className="min-w-0 rounded-md border border-app-border bg-transparent p-2" value={subject} maxLength={gmailPolicy.subjectLength} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Message
            <textarea className="min-w-0 rounded-md border border-app-border bg-transparent p-2" value={body} rows={6} maxLength={gmailPolicy.bodyLength} onChange={(e) => setBody(e.target.value)} />
          </label>
          </fieldset>
          {gmail?.sender && <p className="text-sm [overflow-wrap:anywhere]">Connected as {gmail.sender}</p>}
          {confirm && gmail?.sender ? (
            <div className="rounded-app-control border border-app-border bg-app-surface-raised p-3 text-sm">
              <strong>Confirm direct send</strong>
              <p className="[overflow-wrap:anywhere]">From {gmail.sender} to {recipient}</p>
              <div className="flex flex-wrap gap-2">
                <Button ref={confirmCancel} type="button" variant="secondary" aria-disabled={busy === "send"} onClick={() => {
                  restoreSendFocus.current = true;
                  setConfirm(false);
                }}>Cancel</Button>
                <Button type="button" loading={busy === "send"} onClick={() => void send()}>Confirm send</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={openGmail}>
                <BrandIcon brand="gmail" />
                Open draft in Gmail
              </Button>
              {gmail?.enabled && !gmail.sender
                ? <Button type="button" variant="secondary" disabled={!emailVerified} loading={busy === "connect"} onClick={connect}><BrandIcon brand="gmail" />Connect Gmail</Button>
                : <Button ref={sendTrigger} type="button" disabled={!emailVerified || !gmail?.sender || !!delivery || !body.trim()} aria-disabled={!!busy} onClick={() => {
                  setError("");
                  setNotice("");
                  setConfirm(true);
                }}>Send directly</Button>}
              {gmail?.sender && <Button type="button" variant="ghost" disabled={!!busy} onClick={() => void disconnect()}>Disconnect Gmail</Button>}
            </div>
          )}
          {gmail && !gmail.enabled && <p className="muted">Direct Gmail sending is off.</p>}
          {!emailVerified && <p className="muted">Verify your email to send directly. <a className="text-app-primary-strong underline" href="/account#verify-title" target="_blank" rel="noreferrer">Open account settings</a></p>}
        </section>
      )}
      <div ref={status} tabIndex={-1} className="contact-feedback">
        <p role="status" aria-live="polite" className="text-sm">{notice || (busy === "connect" ? "Waiting for Gmail sign-in…" : busy === "send" ? "Sending your message…" : "")}</p>
        {error && <p role="alert" className="error">{error}</p>}
      </div>
      </div>
    </dialog>
  );
}
