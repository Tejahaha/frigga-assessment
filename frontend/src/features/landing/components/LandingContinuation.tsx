import { csvPolicy } from "../../../shared/csv/csv.policy.js";
import { rateLimitPolicy } from "../rateLimit.policy.js";
import { ArrowRight, Check, FileCheck2, LockKeyhole, Mail, ArrowDownToLine } from "lucide-react";

import Logo from "../../../shared/branding/Logo.js";
import "../styles/landing-continuation.css";

const number = (value: number) => value.toLocaleString("en-US");
const limits = csvPolicy;
const rates = rateLimitPolicy;
const minutes = (ms: number) => ms / 60_000;

const exampleIssues = [
  { record: 3, candidate: "Daniel Okafor", value: "daniel.okafor@northwind", issue: "Invalid email format" },
  { record: 5, candidate: "Priya Shah", value: "Matches record 2", issue: "Duplicate record" },
  { record: 6, candidate: "Sam Lee", value: "Applied date is empty", issue: "Missing required value" },
];

const engineering = [
  {
    title: "A clear path through the system",
    text: "A React interface talks to a versioned Express API. Routes, controllers, services and repositories each have a distinct job. CSV parsing, validation, fixes and export live in a pure rules engine, separate from HTTP and database code. The browser checks form entries, and the API validates each request independently.",
  },
  {
    title: "Account-scoped MongoDB storage",
    text: "Strict Mongoose schemas, unique indexes and numbered migrations define what can be stored. Check history and job lookups are scoped to the signed-in account. History stores summary counts and check metadata, not filenames or uploaded cells. Expiring tokens, OAuth state and other temporary records have TTL indexes; expiry cleanup is asynchronous.",
    note: "Readiness requires a connected database, completed migrations and replica-set support for transactions. Connection retries and short database timeouts help failures surface clearly. Replica-set support alone does not imply backups or high availability.",
  },
  {
    title: "Sessions and Google permissions",
    text: "Passwords use salted scrypt hashes. Short-lived access tokens stay in browser memory; refresh tokens rotate, and detected reuse ends sessions. Repeated wrong passwords trigger an account lockout. Password resets and logout everywhere invalidate sessions. Google sign-in, Sheets access and Gmail sending use separate flows; stored Google grants are encrypted with AES-256-GCM and bound to the account and purpose.",
  },
  {
    title: "Protection at the request boundary",
    text: "Strict input schemas, query-filter sanitization, bounded uploads and checks on the origin of state-changing requests protect the API boundary. Security headers restrict script sources and framing. HSTS is enabled in production. Cleaned exports check for possible spreadsheet formulas and can block export until those warnings are resolved.",
    note: "Files are parsed on the server. These controls reduce specific risks; they are not a promise that every file is safe for every destination.",
  },
  {
    title: "Rate limits with a clear retry time",
    text: `Default limits allow ${rates.api.limit} API requests per minute, ${rates.auth.limit} failed authentication attempts per ${minutes(rates.auth.windowMs)} minutes, and ${rates.refresh.limit} failed refresh attempts per ${minutes(rates.refresh.windowMs)} minutes when a refresh cookie is present. Successful authentication and refresh calls do not count toward their respective failure limits.`,
    note: `Heavy uploads default to a burst of ${rates.uploads.burst}, restoring one token every ${rates.uploads.refillMs / 1000} seconds. Email requests allow a burst of ${rates.email.burst}, restoring one every ${rates.email.refillMs / 1000} seconds. Rechecks and fix previews use the API limit. A rate-limited response supplies a retry wait. Upload burst can be configured; counters are per process and reset on restart.`,
  },
  {
    title: "Background work that can recover",
    text: "Selected upload, Sheets and Gmail actions use idempotency keys to recognize repeated requests. Mongo-backed jobs use atomic claims, bounded concurrency and exponential retries for server-side failures. Expired locks can be recovered, and saved progress helps a retry continue work. Job payloads and sensitive outputs are encrypted in temporary files, with cleanup for expired and orphaned files.",
    note: "Retries do not guarantee exactly-once delivery from an external service. Health and readiness endpoints distinguish a running process from a ready database, and shutdown waits for active work within a deadline.",
  },
  {
    title: "Useful diagnostics, less sensitive data",
    text: "Structured request logs include a request ID, status and duration. Request serializers omit bodies, headers and query strings; configured redaction paths cover credentials, contact fields and CSV values. Security events record failed logins, lockouts, token reuse and rejected origins. Error responses include a request ID while unexpected stack traces stay server-side.",
    note: "When configured, Sentry scrubs request bodies, headers and query strings and reduces user context to an ID. Error reporting is optional; this describes the implementation, not a claim about which monitoring services are enabled in a deployment.",
  },
  {
    title: "Small safeguards for everyday use",
    text: "Fixes can be previewed before applying and undone. Working-copy revision checks help prevent exporting a stale result while a recheck is pending. Pending actions guard against repeated clicks. Session refresh is coordinated across tabs where Web Locks are supported. History has its own loading and error state, while keyboard focus, readable feedback and reduced-motion support keep the interface usable.",
  },
];

export default function LandingContinuation() {
  return (
    <div className="landing-continuation page-container">
      <section id="how-it-works" className="lc-section" aria-labelledby="workflow-title">
        <div className="lc-heading">
          <h2 id="workflow-title">How AnyCSV checks your file</h2>
          <p>
            A spreadsheet can hide a missing field or a repeated row. AnyCSV shows you which records need
            a second look.
          </p>
        </div>
        <ol className="lc-steps">
          <li>
            <span className="lc-step-number">1</span>
            <h3>Choose your file</h3>
            <p>
              Open a comma-separated CSV with a header row. AnyCSV checks each value against your column
              rules.
            </p>
          </li>
          <li>
            <span className="lc-step-number">2</span>
            <h3>Review rejected rows</h3>
            <p>See passing and rejected counts, then follow each issue to its record and column.</p>
          </li>
          <li>
            <span className="lc-step-number">3</span>
            <h3>Download passing rows</h3>
            <p>Apply the fixes you choose, recheck the working copy, and download the rows that pass.</p>
          </li>
        </ol>
        <figure className="lc-demo" aria-labelledby="usage-demo-title">
          <figcaption>
            <h3 id="usage-demo-title">Watch how to use AnyCSV</h3>
            <p>Follow along with a recording of the website</p>
          </figcaption>
          <video
            controls
            playsInline
            preload="none"
            aria-label="How to use AnyCSV"
            src={`${import.meta.env.BASE_URL}landing/videos/demo.mp4`}
          >
            <a href={`${import.meta.env.BASE_URL}landing/videos/demo.mp4`}>Download the usage demo</a>
          </video>
        </figure>
        <figure className="lc-sample">
          <figcaption>
            <span>
              <FileCheck2 aria-hidden="true" /> Rejected rows
            </span>
            <span>Example hiring data</span>
          </figcaption>
          <table>
            <thead>
              <tr>
                <th scope="col">Record</th>
                <th scope="col">Candidate</th>
                <th scope="col">Value to review</th>
                <th scope="col">Reason</th>
              </tr>
            </thead>
            <tbody>
              {exampleIssues.map(({ record, candidate, value, issue }) => (
                <tr key={record}>
                  <td>{record}</td>
                  <th scope="row">{candidate}</th>
                  <td>{value}</td>
                  <td className="lc-issue">{issue}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="lc-mobile-issues">
            {exampleIssues.map(({ record, candidate, value, issue }) => (
              <div key={record}>
                <dt>
                  Record {record} · {candidate}
                </dt>
                <dd>{value}</dd>
                <dd className="lc-issue">{issue}</dd>
              </div>
            ))}
          </dl>
          <p className="lc-example-note">
            Required fields and value types depend on your selected column rules. Examples are fictional.
          </p>
        </figure>
      </section>

      <section id="working-copy" className="lc-section lc-split" aria-labelledby="working-title">
        <div className="lc-heading">
          <h2 id="working-title">Edit a copy and keep your original</h2>
          <p>
            Preview each fix before you apply it. You can undo changes or download the original file
            exactly as you uploaded it.
          </p>
          <ul className="lc-check-list">
            <li>
              <Check aria-hidden="true" /> Remove duplicate rows
            </li>
            <li>
              <Check aria-hidden="true" /> Align dates and fill blank values
            </li>
            <li>
              <Check aria-hidden="true" /> Set column types, required fields and unique values
            </li>
          </ul>
        </div>
        <div className="lc-copy-visual" aria-label="Original file and working copy illustration">
          <div className="lc-file-original">
            <LockKeyhole aria-hidden="true" />
            <div>
              <strong>Original CSV</strong>
              <p>As uploaded</p>
            </div>
            <span>Preserved</span>
          </div>
          <div className="lc-copy-connector" aria-hidden="true">
            Working copy
          </div>
          <div className="lc-file-working">
            <FileCheck2 aria-hidden="true" />
            <h3>Preview your changes</h3>
            <p>Your chosen fixes update the copy used for cleaned downloads and Google Sheets.</p>
            <div className="lc-preview-line">
              <span>Duplicate rows</span>
              <span>Remove later copies</span>
            </div>
            <div className="lc-preview-line">
              <span>Original row order</span>
              <span>Kept</span>
            </div>
          </div>
        </div>
      </section>

      <section id="missing-details" className="lc-contact" aria-labelledby="contact-title">
        <Mail aria-hidden="true" />
        <div>
          <h2 id="contact-title">Ask a contact for a missing value</h2>
          <p>
            Use contact details found in a row to prepare a message. Review the recipient and text, then
            open Gmail compose or connect Gmail to send after confirmation.
          </p>
        </div>
        <p className="lc-small">
          Google features require server configuration and your permission. Sending from Gmail also
          requires a verified account.
        </p>
      </section>

      <section id="export-options" className="lc-section lc-split" aria-labelledby="export-title">
        <div className="lc-heading">
          <h2 id="export-title">Export to CSV or Google Sheets</h2>
          <p>Download the passing rows as a CSV or create a Google Sheet from your selected copy.</p>
          <p className="lc-small">Your destination may have additional import rules.</p>
        </div>
        <div className="lc-destinations">
          <div>
            <ArrowDownToLine aria-hidden="true" />
            <h3>CSV download</h3>
            <p>Choose the cleaned copy or your unchanged original.</p>
          </div>
          <div>
            <FileCheck2 aria-hidden="true" />
            <h3>Google Sheets</h3>
            <p>Connect Google to create a sheet from the selected data.</p>
          </div>
          <div className="lc-guides">
            <h3>Import guides</h3>
            <p>Find instructions for these tools beside the export controls.</p>
            <span>Excel</span>
            <span>Airtable</span>
            <span>Notion</span>
          </div>
        </div>
      </section>

      <section id="data-handling" className="lc-section" aria-labelledby="privacy-title">
        <div className="lc-heading">
          <h2 id="privacy-title">What happens to your data</h2>
          <p>
            Your CSV is sent to the server for processing. Here is what stays in your tab, what is saved,
            and when temporary copies are used.
          </p>
        </div>
        <dl className="lc-data-list">
          <div>
            <dt>In your browser</dt>
            <dd>
              The current file and working copy stay available in your tab. Keep a download before
              leaving or reloading.
            </dd>
          </div>
          <div>
            <dt>In your account history</dt>
            <dd>
              Check summaries contain counts and check metadata. They do not contain your filename,
              uploaded cells, row emails or per-row errors.
            </dd>
          </div>
          <div>
            <dt>During background work</dt>
            <dd>
              Google Sheets imports and model comparisons use encrypted temporary job files. Stored
              Google permissions are encrypted separately.
            </dd>
          </div>
        </dl>
        <dl className="lc-limits">
          <div>
            <dt>Maximum file size</dt>
            <dd>{limits.maxFileBytes / 1_048_576} MiB</dd>
          </div>
          <div>
            <dt>Data records</dt>
            <dd>{number(limits.maxDataRecords)}</dd>
          </div>
          <div>
            <dt>Characters per field</dt>
            <dd>{number(limits.maxFieldCodePoints)}</dd>
          </div>
          <div>
            <dt>Columns</dt>
            <dd>{number(limits.maxColumns)}</dd>
          </div>
        </dl>
      </section>

      <section id="under-the-hood" className="lc-section" aria-labelledby="engineering-title">
        <div className="lc-heading">
          <h2 id="engineering-title">How AnyCSV works under the hood</h2>
          <p>See how AnyCSV processes a file, manages permissions and recovers from interrupted jobs.</p>
        </div>
        <div className="lc-architecture" aria-label="System architecture">
          <span>React interface</span>
          <span aria-hidden="true">→</span>
          <span>Express API &amp; CSV rules</span>
          <span aria-hidden="true">→</span>
          <span>
            Account-scoped MongoDB
            <br />
            <small>Background jobs · Google when requested</small>
          </span>
        </div>
        <div className="lc-engineering-list">
          {engineering.map(({ title, text, note }) => (
            <details key={title}>
              <summary>{title}</summary>
              <div>
                <p>{text}</p>
                {note && <p>{note}</p>}
              </div>
            </details>
          ))}
        </div>
      </section>

      <section className="lc-closing" aria-labelledby="closing-title">
        <Logo size={38} />
        <h2 id="closing-title">Get your CSV ready to import</h2>
        <p>Check a file, review rejected rows and export the rows that pass</p>
        <a className="checker-link" href="/check">
          Open checker <ArrowRight aria-hidden="true" />
        </a>
        <p className="lc-small">Sign in to check a file and save a summary</p>
      </section>
    </div>
  );
}

export function LandingFooter() {
  return (
    <footer className="lc-footer page-container">
      <div className="lc-footer-top">
        <div>
          <a className="brand" href="/" aria-label="AnyCSV home">
            <Logo size={28} />
            <span>AnyCSV</span>
          </a>
          <p>Get your CSV ready to import</p>
        </div>
        <nav aria-label="Product">
          <h2>Product</h2>
          <a href="/check">Open checker</a>
          <a href="/#how-it-works">How it works</a>
          <a href="/#export-options">Export options</a>
        </nav>
        <nav aria-label="About AnyCSV">
          <h2>Behind the product</h2>
          <a href="/#working-copy">Your working copy</a>
          <a href="/#data-handling">Data handling</a>
          <a href="/#under-the-hood">Under the hood</a>
        </nav>
      </div>
      <div className="lc-footer-bottom">
        <span>AnyCSV</span>
        <a href="#landing-title">Back to top ↑</a>
      </div>
    </footer>
  );
}
