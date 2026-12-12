/**
 * Deliver account emails through the configured transport.
 *
 * Takes: Settings, an optional test sink, then recipient, subject and body.
 * Returns: A SendEmail function that resolves when the transport/sink completes.
 * Expected: Use SMTP when configured; otherwise print locally or collect in the test sink.
 */
// The one way the app sends mail. SMTP through nodemailer when SMTP_URL is set; otherwise
// (development and tests) the message is handed to a sink: printed to the console or collected by a test.
import nodemailer from "nodemailer";
import type { Settings } from "../config.js";

export type Email = {
  to: string;
  subject: string;
  text: string;
};

export type SendEmail = (email: Email) => Promise<void>;

export function createEmailSender(settings: Settings, sink?: (email: Email) => void): SendEmail {
  if (settings.email.smtpUrl && !sink) {
    const transport = nodemailer.createTransport(settings.email.smtpUrl);
    return async (email) => {
      await transport.sendMail({ from: settings.email.from, ...email });
    };
  }
  const deliver =
    sink ??
    ((email: Email) => {
      // Development only: the link is the point of the message, so print it for the developer.
      process.stdout.write(
        `\n--- email to ${email.to} ---\n${email.subject}\n\n${email.text}\n---\n`,
      );
    });
  return async (email) => deliver(email);
}
