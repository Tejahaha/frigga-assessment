import { useEffect, useRef, useState } from "react";
import type { RowContacts } from "../../backend/core/src/contact.js";
import { appConfig } from "../../shared/app.config.js";
import { Button } from "./components/arc/button/button.js";
import { ApiError } from "./api/client.js";
import { disconnectGmail, getGmailStatus, sendGmail, type GmailStatus } from "./features/checks/gmail.js";

export type ContactSelection = RowContacts & { record: number; issues: string[] };

export default function ContactPanel({ contact, onClose }: { contact: ContactSelection; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [recipient, setRecipient] = useState(contact.emails[0] ?? "");
  const [phone, setPhone] = useState(contact.phones[0] ?? "");
  const [subject, setSubject] = useState(`CSV Preflight: Record ${contact.record}`);
  const [body, setBody] = useState(() => [
    "Hi,",
    "",
    `Could you review record ${contact.record} in the CSV?`,
    ...contact.issues.map((issue) => `- ${issue}`),
    "",
    "Thank you",
  ].join("\n"));
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [gmail, setGmail] = useState<GmailStatus | null>(null);
  const [busy, setBusy] = useState<"connect" | "send" | "disconnect" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [delivery, setDelivery] = useState<"sent" | "unknown" | null>(null);
  const pending = useRef(false);
  const closeConnect = useRef<(() => void) | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
    return () => closeConnect.current?.();
  }, []);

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
    setError("");
    setNotice("");
    try {
      await navigator.clipboard.writeText(phone);
      setNotice("Copied");
    } catch {
      setError("Could not copy the number. Select it and copy it manually.");
    }
  }

  function openGmail() {
    setError("");
    setNotice("");
    const url = new URL("https://mail.google.com/mail/");
    url.search = new URLSearchParams({ view: "cm", fs: "1", to: recipient, su: subject, body }).toString();
    if (url.href.length > appConfig.gmail.composeUrlLength) {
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
    if (pending.current) return;
    setError("");
    setNotice("");
    const popup = window.open(appConfig.apiRoutes.gmailStart, "preflight-gmail", "popup,width=520,height=680");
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
  }

  async function send() {
    if (!gmail?.sender || pending.current || delivery || !body.trim()) return;
    pending.current = true;
    setBusy("send");
    setError("");
    setNotice("");
    try {
      const receipt = await sendGmail({ sender: gmail.sender, to: recipient, subject, body, requestKey: crypto.randomUUID() });
      if (!receipt.messageId) throw new Error("Missing message ID");
      setDelivery("sent");
      setNotice("Sent");
    } catch (e) {
      if (!(e instanceof ApiError) || e.code === "DELIVERY_UNKNOWN") {
        setDelivery("unknown");
        setError("Delivery status unknown. Check Gmail Sent before sending again.");
      } else {
        if (e.status === 401) setGmail({ enabled: true, sender: null });
        setError(e.message);
      }
    } finally {
      pending.current = false;
      setBusy(null);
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
    <dialog ref={dialog} className="confirm-dialog contact-dialog m-auto w-[min(540px,calc(100vw-32px))] max-w-none rounded-app-data-compact border border-app-border bg-app-surface p-6 text-app-text" aria-labelledby="contact-title" onClose={onClose} onCancel={(event) => { if (busy === "send") event.preventDefault(); }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id="contact-title">Contact for record {contact.record}</h3>
        <Button type="button" variant="ghost" disabled={busy === "send"} onClick={() => dialog.current?.close()}>Close</Button>
      </div>
      {contact.phones.length > 0 && (
        <section aria-label="Phone contact" className="grid gap-2 border-t border-app-border pt-3">
          <label className="grid gap-1 text-sm">
            Phone number
            <select value={phone} onChange={(e) => { setPhone(e.target.value); setNotice(""); setError(""); }}>
              {contact.phones.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <a href={`tel:${phone}`} className="underline">Call {phone}</a>
            <Button type="button" variant="secondary" onClick={() => void copyPhone()}>Copy number</Button>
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
            <input className="min-w-0 rounded-md border border-app-border bg-transparent p-2" value={subject} maxLength={appConfig.gmail.subjectLength} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Message
            <textarea className="min-w-0 rounded-md border border-app-border bg-transparent p-2" value={body} rows={6} maxLength={appConfig.gmail.bodyLength} onChange={(e) => setBody(e.target.value)} />
          </label>
          </fieldset>
          {gmail?.sender && <p className="text-sm [overflow-wrap:anywhere]">Connected as {gmail.sender}</p>}
          {confirm && gmail?.sender ? (
            <div className="rounded-app-control border border-app-border bg-app-surface-raised p-3 text-sm">
              <strong>Confirm direct send</strong>
              <p className="[overflow-wrap:anywhere]">From {gmail.sender} to {recipient}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={busy === "send"} onClick={() => void send()}>{busy === "send" ? "Sending…" : "Confirm send"}</Button>
                <Button type="button" variant="secondary" disabled={busy === "send"} onClick={() => setConfirm(false)}>Cancel</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={openGmail}>
                <img src="/destination-file.svg" alt="" width={16} height={16} />
                Send via Gmail
              </Button>
              {gmail?.enabled && !gmail.sender
                ? <Button type="button" variant="secondary" disabled={!!busy} onClick={connect}>{busy === "connect" ? "Connecting…" : "Connect Gmail"}</Button>
                : <Button type="button" disabled={!gmail?.sender || !!busy || !!delivery || !body.trim()} onClick={() => {
                  setError("");
                  setNotice("");
                  setConfirm(true);
                }}>Send directly</Button>}
              {gmail?.sender && <Button type="button" variant="ghost" disabled={!!busy} onClick={() => void disconnect()}>Disconnect Gmail</Button>}
            </div>
          )}
          {gmail && !gmail.enabled && <p className="muted">Direct Gmail sending is off.</p>}
        </section>
      )}
      <p role="status" aria-live="polite" className="text-sm">{notice}</p>
      {error && <p role="alert" className="error">{error}</p>}
    </dialog>
  );
}
