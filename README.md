# AnyCSV

**Get your CSV ready to import.** AnyCSV finds the rows that would break an import, tells you why, helps you fix them on a copy, and gives you a clean file. Your original is never changed.

[![AnyCSV: click to download the demo video](frontend/public/landing/posters/thumbnail_1280x720.png)](https://github.com/Tejahaha/frigga-assessment/raw/master/frontend/public/landing/videos/demo.mp4)

**▶ [Download the demo video](https://github.com/Tejahaha/frigga-assessment/raw/master/frontend/public/landing/videos/demo.mp4)** (MP4, 60 seconds, 1080p, 37 MB, no sign-in needed). It shows the real app: checking a file, setting rules, fixing dates, emailing a contact and creating a Google Sheet.

| I want to… | Go to |
| --- | --- |
| See how I used AI, and what I was responsible for | [How I used AI agents](#how-i-used-ai-agents) · [Full Code0 walkthrough](docs/how-i-used-code0.md) |
| Understand the product | [What it does](#what-it-does) · [Try it in two minutes](#try-it-in-two-minutes) |
| Run it | [Run it locally](#run-it-locally) · [If something goes wrong](#if-something-goes-wrong) |
| Know the exact rules | [How rows are judged](#how-rows-are-judged) · [Limits](#limits) |
| See how it is built | [How it works inside](#how-it-works-inside) · [API](#api) · [Find your way around the code](#find-your-way-around-the-code) |
| Check the data handling | [Where your data goes](#where-your-data-goes) |
| Know what is and isn't proven | [What was checked](#what-was-checked) · [Known issues](#known-issues) |
| Evaluate the project from its documents | [Project documents](#project-documents) |

## What it does

Tools such as an ATS, a CRM or a spreadsheet often reject a whole file because of a few bad rows: a broken email, a repeated row, a missing value. The error rarely says which row. AnyCSV does.

It is for people who move files between systems, such as HR and operations teams. It works with any comma-separated file that has a header row, not one fixed template.

| Step | What you do | What AnyCSV does |
| --- | --- | --- |
| 1. Check | Upload a CSV | Counts passing and rejected rows, and gives the record number and reason for each problem |
| 2. Set rules | Mark columns as required or unique, or change their type | Checks the file again with your rules. You can save a set of rules and reuse it on the next file |
| 3. Fix | Choose a fix and preview it | Shows before and after values. Apply it, or undo the last one |
| 4. Follow up | Select the contact button on a rejected row | Finds the email or phone number in that row and drafts a message. Open it in Gmail, or send it from your connected Gmail |
| 5. Export | Choose the cleaned or the original file | Downloads a CSV or creates a new Google Sheet. Has import steps for Excel, Airtable and Notion |

There are four fixes: **remove duplicates**, **align dates** to `YYYY-MM-DD`, **fill blanks**, and **multiply two columns** into a new one. You can also download only the rejected rows, with a "Problem" column that explains each one.

**Extra: model comparison.** After you add a multiplied column, AnyCSV can test whether it helps a simple prediction model. See [Model comparison](#model-comparison).

## How I used AI agents

I built AnyCSV with help from **Code0**, an extension that runs AI agents on my project. I gave each agent one job, much like asking a colleague to review one part of the work. They looked for problems and reported back. **I decided what to do about each report, and I am responsible for everything in this project.**

### What each agent helped with

| Agent | What I asked it to do | How it helped |
| --- | --- | --- |
| **Bug Hunter** | Look for things that don't work | Found two bugs that could lose a valid row or refuse a valid file. Both are now fixed. It also confirmed the sign-out bug, which is now fixed |
| **Tester** | Find what wasn't being tested, and test it | Found that signing out could sometimes be undone. Now fixed |
| **Security Reviewer** | Look for ways the app could be unsafe | Found two weaknesses. Neither is fixed yet |
| **README Drift Reviewer** | Compare the documents with the real app each time I push code | Noticed that the demo video was missing and the privacy section was incomplete. Both are corrected |
| **Backend Summary** | Explain how the server side is organized | Gave me a map of the server code |
| **Frontend Auditor** | Explain how the website side is organized | Gave me a map of every page and what each one does |
| **Git Helper** | Help me publish the reorganized project safely | Checked for private files and wrote the steps to follow. It was blocked before it could publish anything |
| **API Contract Auditor** | Compare the requests the website makes with what the server accepts | Listed 33 routes (all but the two development-only docs pages). Every website request it found has a matching server route. It also flagged the sign-out bug, now fixed, and that the website and server keep separate lists of routes that could drift apart |
| **Frontend State Tracker** | Work out what the website sends when you upload a CSV, and what survives a reload | Traced the real request, and showed that only saved counts can come back after a reload |
| **Backend Response Checker** | Compare that request with the server code | Found no mismatch in the reviewed source |

**README Drift Reviewer at work.** Its recent runs, each started by a push to `master`:

![Code0 settings for the README Drift Reviewer, with five completed runs listed under Recent runs, each labeled "pushed master"](docs/agent_works/review_drift_reviewer_working.png)

### What I was accountable for

- **Direction:** what AnyCSV does, who it is for, and what to leave out.
- **The agents' work:** what each one was asked to do, and the limits it worked under. For example, the README Drift Reviewer can read and report, but can't change anything.
- **Decisions:** which findings to act on, and which could wait. I also chose to split the app in two, use a hosted database, and remove the automated tests from this version.
- **The result:** what was published, including any mistakes. The problems I haven't fixed are listed under [Known issues](#known-issues).

### Code0: CSV upload and reload trace

This is the short version. The [full walkthrough](docs/how-i-used-code0.md) covers the setup, each problem and what I learned.

**Goal.** I wanted to know whether the website and the server agree on what a CSV upload looks like, and what is left after you reload the page.

**How I used Code0.** I created two read-only helpers, Frontend State Tracker and Backend Response Checker, and had the main Code0 agent coordinate them. The frontend helper worked out the request from the website code. The backend helper compared that unchanged request with the server code. The frontend helper then worked out what the response would change on screen and what would survive a reload. I reviewed the visible helper calls and run IDs, and checked that the request details were carried into the backend handoff.

![The main Code0 agent has called Frontend State Tracker with the upload task and is waiting for its findings](docs/agent_works/using_frontend_state_tracker.png)

*The main agent has handed the upload task to Frontend State Tracker and is waiting for its reply.*

**What got in the way.** Early attempts only checked playbooks or reported that the helpers couldn't be called. A focused test with the native invocation tool started a helper, but its first task left out the marker text I had asked for. I retried with the complete instruction, and run `s1797102781024117` returned the marker exactly. The lesson was that every call must carry its full context. Creating a shared task file was blocked during approval setup, so the main agent passed findings between helpers directly. Some helper runs couldn't open the source, so it also gave them short, labeled excerpts. The backend retry (`s1797103613811543`) and the reload retry (`s1797103882486317`) then completed.

**Result.** No mismatch found in the reviewed source.

- **Upload:** the website sends `POST /api/v1/checks` as multipart with one `file` part ([`api.ts`](frontend/src/features/checks/api.ts)). The [server route](backend/src/modules/checks/routes.ts) accepts that shape, and its response has the fields the page uses.
- **Example:** for a two-row sample, the trace predicted 2 total, 1 passed and 1 rejected, subject to validation.
- **Reload:** the [checker page](frontend/src/features/checks/Checker.tsx) keeps the file and full result in memory. After a reload, the page [fetches history again](frontend/src/features/checks/useCheckHistory.ts). If the check summary was saved and loads, its counts can reappear. The original file, rejected-row details and downloads can't be restored from [that summary](backend/src/modules/checks/repository.ts).

**Limits.** This was a manual, read-only trace of the source at commit `1774aca`. No live upload, browser reload, database write or automatic Git trigger was verified as part of it. It did not establish everything that separate retry (idempotency) records contain or how long they are kept. No app code changed.

### How Code0 helped overall

It gave me **extra reviewers** on a project I was responsible for alone. They found real problems that I could then fix or be open about, and they left a written record of what they checked.

It had limits. Some agents couldn't finish their checks because they weren't allowed to create files or run the full app. A report could also go out of date as the project changed. So an agent's report is a reason to look closer, not proof that everything works.

<details>
<summary><strong>Read the agents' original notes and reports</strong></summary>

These are technical records from the day each agent ran. Some mention files that no longer exist.

| Agent | Notes or instructions | Report |
| --- | --- | --- |
| Backend Summary | [backend_summary.txt](docs/agents/backend_summary.txt) | [backend_summary.md](docs/agents_op/backend_summary.md) |
| Bug Hunter | [bug_hunter.txt](docs/agents/bug_hunter.txt) | [bugs.md](docs/agents_op/bugs.md) |
| Tester | [tester.txt](docs/agents/tester.txt) | [tester.md](docs/agents_op/tester.md) |
| Security Reviewer | [security.txt](docs/agents/security.txt) | [security.md](docs/agents_op/security.md) |
| Git Helper | [git_helper.txt](docs/agents/git_helper.txt) | No separate report |
| Frontend Auditor | [frontend-auditor.txt](docs/agents/frontend-auditor.txt) | [frontend-auditor.md](docs/agents_op/frontend-auditor.md) |
| README Drift Reviewer | [readme-drift-reviewer.md](docs/agents/readme-drift-reviewer.md) | [readme-drift-reviewer.md](docs/agents_op/readme-drift-reviewer.md), an earlier manual run |
| API Contract Auditor | [api-contract-auditor.txt](docs/agents/api-contract-auditor.txt) | [api-contract-auditor.md](docs/agents_op/api-contract-auditor.md) |

</details>

## Try it in two minutes

You need an account, because every check belongs to one. Once the app is [running](#run-it-locally), open the checker and choose a sample story, or download the demo CSV from the same page.

**Sample story, "Find the bad rows":** 12 rows checked, 9 pass, 3 rejected.

| Record | Problem |
| --- | --- |
| 4 | `daniel.okafor@northwind` is not a valid email |
| 7 | Same as record 2 in every cell |
| 10 | Has 4 of the header's 5 columns. Missing: Recruiter |

**Demo file, [`demo.csv`](frontend/public/checks/demo.csv):** 100 rows checked, 97 pass, 3 rejected. Record 99 has a missing column, record 100 a bad email, and record 101 repeats record 2.

The header is record 1, so the first data row is record 2. The [`testing/`](testing/README.md) folder has 44 more files, good and bad, with the result to expect from each. All names and data are fictional.

## Run it locally

AnyCSV is two separate apps: an API in `backend/` and a website in `frontend/`. You run each in its own terminal. There is no `npm` command at the root.

**You need** Node 22 (22.20.0 or later), npm 10 or later, and a MongoDB **replica set**. Google and email accounts are optional.

### 1. Get the code

```sh
git clone -c core.autocrlf=false -b master https://github.com/Tejahaha/frigga-assessment.git
cd frigga-assessment
```

Both options matter. The current code is on `master`, while GitHub opens the older `main` by default. `core.autocrlf=false` stops Git on Windows from changing line endings, which would make the [formatting check fail](#what-was-checked).

### 2. Get a database

Use either one:

- **MongoDB Atlas:** create a free cluster, add a database user, and allow your IP address. Atlas clusters are already replica sets. Copy the `mongodb+srv://…` address.
- **Docker:** run the two commands below, then use `mongodb://127.0.0.1:27017/?replicaSet=rs0`. These are standard MongoDB commands; I have not tested this option with AnyCSV.

```sh
docker run -d --name anycsv-mongo -p 127.0.0.1:27017:27017 mongo:7 --replSet rs0
docker exec anycsv-mongo mongosh --quiet --eval "rs.initiate({_id:'rs0',members:[{_id:0,host:'127.0.0.1:27017'}]})"
```

### 3. Start the API

Create `backend/.env` with these three lines, using your own database address:

```ini
MONGO_URI=mongodb+srv://USERNAME:PASSWORD@YOUR_CLUSTER.mongodb.net/?retryWrites=true&w=majority
APP_ORIGIN=http://127.0.0.1:5173
FRONTEND_ORIGIN=http://127.0.0.1:5173
```

```sh
cd backend
npm ci
npm run dev
```

Open http://127.0.0.1:3000/ready. A success response means the database is connected and set up.

> [`backend/.env.example`](backend/.env.example) explains every setting, but don't copy it unchanged. Its blank `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `SENTRY_DSN` and `SENTRY_FRONTEND_DSN` lines stop the server from starting. Fill them in or delete them.

### 4. Start the website

In a second terminal, from the project root:

```sh
cd frontend
npm ci
npm run dev
```

Open **http://127.0.0.1:5173**.

### 5. Create an account

Sign up with any email address and a password of at least 10 characters. No email is sent when `SMTP_URL` is unset. The verification link is **printed in the backend terminal** instead. Open it, then sign in.

### Optional features

| Feature | What to set in `backend/.env` |
| --- | --- |
| Stay signed in after the API restarts | `JWT_SECRET` and `TOKEN_ENCRYPTION_KEY`. The example file has a command to generate each one |
| Real emails | `SMTP_URL`, `EMAIL_FROM` |
| Google Sheets export | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| "Continue with Google" | The two above, plus `GOOGLE_LOGIN_ENABLED=true` |
| Sending from Gmail | `GMAIL_SEND_ENABLED=true`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` |

The callback addresses to register with Google are in [`backend/.env.example`](backend/.env.example). Without Google, you can still check, fix and download files, and open a draft in Gmail.

### If something goes wrong

| What you see | Cause and fix |
| --- | --- |
| `Invalid environment: check …` | The named settings are missing, blank or malformed. Correct or delete those lines |
| `/ready` fails, or "database unavailable" repeats | The API can't reach MongoDB, or it isn't a replica set. On Atlas, check the IP allow list and password |
| "This action must start in AnyCSV." | The browser address doesn't match `FRONTEND_ORIGIN`. Open `http://127.0.0.1:5173`. The website now redirects `localhost` there, so restart it if you still see this. [More detail](docs/troubleshooting.md) |
| PowerShell refuses to run `npm` | Use `npm.cmd` instead |
| No verification email | Look in the backend terminal |
| Formatting check fails on many files | Git changed the line endings. Clone again with the command in step 1 |

## How rows are judged

**A row is rejected when:**

- it has too many or too few cells;
- it is an exact copy of an earlier row;
- a value doesn't match its column's type;
- a **required** column is blank, or a **unique** column repeats a value. Both are off until you turn them on.

**Column types** are text, number, date and email. AnyCSV suggests a non-text type when a column has at least 5 values and 90% of them fit. With fewer values, a header containing "email" or "date" decides. IDs, postal codes, phone numbers and values with leading zeros are not treated as numbers, so `00123` stays `00123`. You can change any type.

**Spaces** around a value are ignored while checking, but are not removed from your file.

**Emails** are checked for shape only. AnyCSV can't tell whether an address exists.

**Some problems apply to the whole file:**

| File | Result |
| --- | --- |
| Uses semicolons, tabs or pipes | Accepted with a notice. The cleaned file uses commas |
| Has a stray quote inside a value | Accepted with a notice. The quote is kept |
| Has a quote that never closes | Refused, naming the line |
| Is an Excel workbook, is not UTF-8, is empty, or has no header | Refused, with the reason |

**The cleaned download is blocked when:**

- no rows pass;
- a date such as `03/11/2026` could be read two ways. Choose day-first or month-first to continue;
- a header or passing cell could run as a spreadsheet formula, because it starts with `=`, `+`, `-` or `@`, or with a tab or line break. Signed numbers such as `-12.50` and international phone numbers are allowed.

The original download is always available, byte for byte. It is not made safe, so the app warns you if it contains possible formulas.

## Limits

| What | Limit |
| --- | --- |
| File size | 1 MiB |
| Data rows | 5,000 |
| Columns | 200 |
| Characters in one cell | 4,096 |
| Fixes on one file | 50 |

| Requests | Limit |
| --- | --- |
| All API requests | 100 per minute |
| New checks, Sheets imports and model comparisons | 10 at once, then one every 6 seconds |
| Emails | 5 at once, then one every 30 seconds |
| Failed sign-in or sign-up attempts | 20 per 5 minutes per network |
| Failed session refreshes | 30 per 15 minutes |
| Wrong passwords on one account | 10 in 15 minutes locks it for 5 minutes |

When you reach a request limit, the API answers 429 and says how long to wait. The values live in [`csv.policy.ts`](backend/core/src/csv.policy.ts), [`rateLimit.policy.ts`](backend/src/middleware/rateLimit.policy.ts) and [`auth/policy.ts`](backend/src/modules/auth/policy.ts).

## How it works inside

```mermaid
flowchart LR
    B["Browser<br/>React website"] -->|"/api requests"| A["Express API"]
    A --> R["CSV rules<br/>backend/core"]
    A --> M[("MongoDB<br/>accounts and counts")]
    A --> W["Background worker"]
    W --> F["Encrypted<br/>temporary files"]
    W --> G["Google Sheets"]
    A --> E["Gmail"]
```

| Layer | Technology |
| --- | --- |
| Website | React 19, TypeScript, Vite, Tailwind CSS |
| API | Node.js 22, Express 5, TypeScript, Zod |
| Database | MongoDB with Mongoose |
| Optional services | Google sign-in, Google Sheets, Gmail, SMTP email, Sentry |

**What happens when you check a file:**

1. The browser sends the file to the API. Choosing a file sends nothing; running the check does.
2. The API confirms who you are, applies the limits, and passes the bytes to the CSV rules.
3. The rules return the passing rows, the rejected rows and the reasons. They use no database or network.
4. If at least one row passed, MongoDB saves the **counts**. The rows go back to your browser and are not saved.
5. Each time you change a rule or a fix, the original file is sent again and every fix is replayed from the start. This is why undo is reliable and the original never changes.

Google Sheets exports and model comparisons take longer, so they run as background jobs. The page asks for the result until it is ready.

**Design choices worth knowing:**

| Choice | Reason |
| --- | --- |
| CSV rules are kept apart from the server code | They can be read and run on their own |
| CSV checks save counts, not rows | The saved check history can't be used to rebuild someone's spreadsheet |
| Retries carry a unique key | A lost connection can't save a check, create a Sheet or send an email twice |
| The job queue uses MongoDB, not Redis | The app runs on one small server, so this avoids a second service |

[`docs/DESIGN-DECISIONS.md`](docs/DESIGN-DECISIONS.md) records each choice, what was rejected, and when to change it.

### Model comparison

This answers one question: does the column you just created help predict another column?

It trains the same simple model with and without the new column, using the same five data splits, and shows both scores. Number targets use ridge regression, scored by mean absolute error. Yes/no targets use logistic regression, scored by balanced accuracy. It needs at least 50 usable rows, and at least 10 of each answer for yes/no targets. The result describes your file only; it is not a general claim about the model.

## Where your data goes

Your file and its name **are sent** to the API to be checked. The file is not processed only in your browser.

| Place | What is there | For how long |
| --- | --- | --- |
| Your browser tab | The file, results and working copy | Until you reload or leave |
| Your browser's local storage | Saved rule templates: template name, column names and rules | Until you delete them or clear site data. They **remain after sign-out and account deletion**, so avoid saving them on a shared computer |
| API memory | The uploaded file | While the request is handled |
| Encrypted temporary files on the server | Rows waiting for a Sheets export or model comparison, and comparison results | Input is deleted when the job succeeds. Leftovers are cleaned up after the job expires |
| MongoDB | Your email, password hash, hashed session and email tokens, check counts, job details, retry records, and encrypted Google permissions | Temporary records expire. The rest stays until you delete your account |
| Google | Only what you choose to send to a Sheet or through Gmail | Controlled by your Google account |

For CSV checks, MongoDB stores summary counts and rule version, not uploaded cells or row-level rejection details. This route's retry records store a request hash, IDs, and a marker indicating whether the summary was saved. **History shows counts and dates, not your files.** You can't reopen an old CSV from it.

Deleting your account removes everything it owns on the server. It does not remove Sheets or emails you already created.

**Main protections:**

- Passwords are hashed with scrypt. Sessions use a 15-minute access token kept in memory and a 7-day cookie that page scripts can't read.
- Each account can reach only its own checks and jobs. Anyone else gets "not found".
- Requests that change data must come from the app's own address.
- Google permissions and job files are encrypted with AES-256-GCM. Google tokens never reach the browser.
- Logs leave out request bodies and hide credentials, contact details and CSV values.

## API

With the API running in development, open http://127.0.0.1:3000/docs for interactive docs. The full specification is [`backend/openapi.json`](backend/openapi.json), and a Postman collection is in [`backend/docs/postman/`](backend/docs/postman).

Every path below starts with `/api/v1`, except `/health` and `/ready`.

| Path | What it does |
| --- | --- |
| `POST /auth/signup`, `/login`, `/refresh`, `/logout`, `/logout-all` | Accounts and sessions |
| `POST /auth/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password`, `/change-password`, `/delete-account` | Account emails, passwords and deletion |
| `GET /auth/me` · `POST /auth/google` | Current user · Google sign-in |
| `POST /checks` · `GET /checks` | Check a file and save its counts · list past counts |
| `POST /checks/preview` | Check again with rules and fixes; saves nothing |
| `POST /checks/evaluate` | Start a model comparison |
| `GET /jobs/:id` · `POST /jobs/:id/retry` | Follow or retry a background job |
| `GET /google/status` · `POST /google/authorize`, `/google/disconnect` | Google Sheets connection |
| `POST /imports` | Create a Google Sheet |
| `GET /gmail/status` · `POST /gmail/authorize`, `/gmail/send`, `/gmail/disconnect` | Gmail connection and sending |
| `GET /client-config` | Public settings for the website |
| `GET /health` · `GET /ready` | Is the server running · is the database ready |

- **Success:** `{ "success": true, "data": … }`
- **Failure:** `{ "success": false, "error": { "code", "message", "details?", "requestId" } }`
- **Signed-in requests** send `Authorization: Bearer <access token>`.
- `POST /checks`, `/imports` and `/gmail/send` also need an `Idempotency-Key` header containing a UUID.
- Google Sheets and Gmail sending need a verified email address.

## Find your way around the code

```text
backend/
  core/src/          CSV rules: reading, checking, fixing, exporting
  src/modules/       One folder per feature: auth, checks, jobs, sheets, gmail, health, docs
  src/middleware/    Sign-in checks, limits, uploads, errors
  src/db/            Database connection and models
frontend/
  src/features/      One folder per feature: checks, import, contacts, evaluation, auth, …
  src/shared/        API client, buttons, branding, CSV helpers
  public/            Videos, images and the demo CSV
docs/                Design decisions, troubleshooting, agent notes and reports
testing/             Sample CSVs with expected results
```

| To change… | Start here |
| --- | --- |
| A CSV limit or message | [`backend/core/src/csv.policy.ts`](backend/core/src/csv.policy.ts) and its copy, [`frontend/src/shared/csv/csv.policy.ts`](frontend/src/shared/csv/csv.policy.ts) |
| How types or rows are judged | [`columns.ts`](backend/core/src/columns.ts) and [`index.ts`](backend/core/src/index.ts) in `backend/core/src` |
| A fix | [`operations.ts`](backend/core/src/operations.ts) and [`FixPanel.tsx`](frontend/src/features/checks/components/FixPanel.tsx) |
| The checker page | [`Checker.tsx`](frontend/src/features/checks/Checker.tsx) |
| What is stored | [`backend/src/db/models.ts`](backend/src/db/models.ts) |
| A server setting | [`backend/src/config.ts`](backend/src/config.ts) |

The two apps never import each other's code, so a changed API or limit must be updated on both sides. For more, read the [backend guide](backend/README.md), the [frontend guide](frontend/README.md) and the [contributor rules](AGENTS.md). Most source folders also have their own README.

**Useful commands,** run inside `backend/` or `frontend/`:

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the app and reloads on changes |
| `npm run verify` | Runs every code check, then builds |
| `npm run build` | Builds for production |
| `npm start` (backend) | Runs the built API |
| `npm run preview` (frontend) | Serves the built website locally |
| `npm run openapi` (backend) | Regenerates the API specification and Postman files |

**To deploy:** run the built API as one instance, and serve `frontend/dist` from a static host. That host must send `/api` to the API and all other unknown paths to `index.html`. Production also needs `NODE_ENV=production`, `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `APP_ORIGIN` (HTTPS) and `SMTP_URL`. [Hosting notes](docs/DESIGN-DECISIONS.md#delivery).

## Project documents

Start with the first two. The rest go deeper into one area.

| Document | What it tells you |
| --- | --- |
| [How I used Code0](docs/how-i-used-code0.md) | How two agents traced a CSV upload, what went wrong, and what the result does and doesn't prove |
| [Design decisions](docs/DESIGN-DECISIONS.md) | Why the app is built this way: each choice, what was rejected, and when to change it |
| [API contract audit](docs/agents_op/api-contract-auditor.md) | The 33 API routes, what they accept and return, and where the website uses them |
| [Backend summary](docs/agents_op/backend_summary.md) | How a request travels through the server, with links to the code |
| [Frontend audit](docs/agents_op/frontend-auditor.md) | Every page, and what happens when you check, fix, export or contact |
| [Bug investigation](docs/agents_op/bugs.md) | The two CSV bugs and the sign-out bug, all now fixed |
| [Sign-out fix](docs/sign-out-fix.md) | What caused the sign-out bug, how it was fixed, how it was checked, and what limits remain |
| [Security review](docs/agents_op/security.md) | The protections found in the code, and two open weaknesses |
| [Test investigation](docs/agents_op/tester.md) | What the removed tests covered, and how the sign-out bug was confirmed |
| [README drift review](docs/agents_op/readme-drift-reviewer.md) | Where an earlier README disagreed with the code |
| [Troubleshooting](docs/troubleshooting.md) | The local sign-in error caused by `localhost`, and its fix |
| [Sample CSVs](testing/README.md) | 44 test files and the result to expect from each |
| [Backend guide](backend/README.md) · [Frontend guide](frontend/README.md) | Setup and folder details for each app |

**What the reports agree on**

| Finding | Reported by | Status |
| --- | --- | --- |
| Removing duplicates could delete the only valid copy of a row | Bug Hunter | Fixed |
| A semicolon file with a comma inside a quoted header was refused | Bug Hunter | Fixed |
| A late session refresh could undo sign-out | Tester, Bug Hunter, API Contract Auditor | [Fixed](docs/sign-out-fix.md) |
| Production accepts an `http://` address | Security Reviewer | **Open** |
| Signing up again cancels the earlier verification link | Security Reviewer | **Open** |

**How to read them.** Each report describes the project on the day it was written.

- Several reports say a build failed with `EPERM`. The agents weren't allowed to write files there. Both builds pass outside that restriction.
- The bug, security and test reports mention tests that were later removed.
- The [red-team brief](testing/REDTEAM.md) describes an older, single-user version of the app. Its setup commands and routes no longer apply.

## What was checked

**This is not an "all tests passed" project.** The repo has no automated test suite. `npm run verify` checks code style, types and formatting, then builds. It does not prove that the features work.

| Check on 12 December 2026 | Result |
| --- | --- |
| Full backend check, fresh Windows clone with Git's line-ending conversion on | **Stopped at formatting.** Lint and types passed, then 61 files failed the formatting check, so the build never ran |
| Full backend check, fresh clone with conversion off (the command in step 1) | Lint, types, formatting and build passed |
| Both apps' full checks, my working copy, after the home page redesign | Passed, including both builds |
| Home, sign-in, sign-up and password reset pages, opened in a browser while signed out | All loaded. The checker sent me to sign-in, as it should |
| Home page at desktop and phone widths | No overlap or sideways scrolling. The demo CSV button downloaded the file |
| [GitHub Actions](https://github.com/Tejahaha/frigga-assessment/actions) on Linux, commit `83295bf` | Both apps' checks and the dependency audit passed |
| Demo CSV, the sample story above, and the two fixed CSV bugs, run through the built CSV rules | Gave the results described in this README |
| Sign-out during a session refresh, nine scenarios run against the real client code with a fake server | Late refreshes undid a sign-out or replaced a newer sign-in before the fix. All nine passed after it |
| Demo video link | Downloads without signing in |

Before the test suites were removed, the last recorded full run stopped with **22 frontend tests passing and 1 failing** because of the sign-out bug, which was fixed afterwards. All 48 unit tests passed. [Full record](docs/agents_op/bugs.md).

**Not checked for this README:** the whole setup with a new database, live Google sign-in, Sheets or Gmail, real email delivery, and a production deployment.

## Known issues

- **Production accepts `http://`.** The API should refuse an insecure address but doesn't. Always use HTTPS when you deploy.
- **Signing up twice cancels the first verification link.** Use the newest link.
- **`.env.example` doesn't work unchanged.** See [step 3](#3-start-the-api). It also gives an old upload limit; the real default is 10 at once, then one every 6 seconds.
- **One server only.** Request limits and job files live on one machine. Running more needs shared storage.
- **A file with no header and only text can't be detected.** Its first row is treated as the header.
- **The home page's first video is a concept film.** [`walkthrough.mp4`](frontend/public/landing/videos/walkthrough.mp4) shows ideas that are not built: matching columns to a template, file names in history, and files that never leave the tab. Use the [demo video](https://github.com/Tejahaha/frigga-assessment/raw/master/frontend/public/landing/videos/demo.mp4) to judge the real app.

## What's next

These are ideas, not features:

- Match a file's columns to the layout another tool expects, including renaming, reordering and leaving out columns.
- Grow the checker into a set of small CSV tools.
- Suggest useful new columns for machine-learning data.

## Credits

Third-party design and asset credits are in [`frontend/ATTRIBUTIONS.md`](frontend/ATTRIBUTIONS.md). AnyCSV was formerly called CSV Preflight, and that name remains in some internal identifiers, such as the database name.
