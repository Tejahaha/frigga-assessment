# How I used Code0: tracing a CSV upload across two agents

**In short:** I created two Code0 helpers, one for the website and one for the server. I had the main Code0 agent pass real findings between them to answer one question: *do both sides agree on what a CSV upload is, and what is left after the page reloads?* No mismatch was found in the reviewed source. The work was read-only and changed no app code.

| | |
| --- | --- |
| **My role** | Chose the question, created the helpers, set their limits, worked through the blockers, and reviewed the calls |
| **Code0's role** | Read the source, handed findings from one helper to the next, and reported the result |
| **Code traced** | Commit `1774aca`, on a separate `qa/workflow-smoke` branch so that `master` was not disturbed |
| **Type of check** | Manual and read-only. It was not a live test |

## The question

A CSV upload crosses two separate apps. The website builds the request and shows the result. The server checks the file and sends the answer. The two apps don't share code, so one can change without the other.

I wanted to know:

1. Does the server accept exactly what the website sends?
2. Does the server return the fields the page uses?
3. What can a user still see after reloading the page?

## The setup

| Agent | Job |
| --- | --- |
| **Main Code0 agent** | Coordinated the work and carried findings between the helpers |
| **Frontend State Tracker** | Worked out the real request from the website code, then what the page shows and keeps |
| **Backend Response Checker** | Compared that request, unchanged, with the server code |

I created both helpers and enabled the main agent to use them. Both were read-only.

```mermaid
flowchart LR
    Q["My question"] --> M["Main Code0 agent"]
    M --> F1["Frontend State Tracker<br/>What is sent?"]
    F1 -->|"actual request"| B["Backend Response Checker<br/>Is it accepted?"]
    B -->|"response findings"| F2["Frontend State Tracker<br/>What survives a reload?"]
    F2 --> R["Result I reviewed"]
```

The order mattered. The backend helper worked from the request the frontend helper had found, not from a guess about it.

![The main Code0 agent has called Frontend State Tracker with the upload task and is waiting for its findings](agent_works/using_frontend_state_tracker.png)

*The main agent has handed the upload task to Frontend State Tracker. The plan above it says to pass the request to the backend helper unchanged, then bring the backend's findings back.*

## What went wrong, and how I recovered

| Problem | What I did | What I learned |
| --- | --- | --- |
| Early attempts only checked playbooks, or reported that the helpers couldn't be called | Ran one small test using the native invocation tool. It started a separate helper run | Prove that one call works before building a workflow on it |
| The first test task left out the marker text the helper was meant to return | Retried with the complete instruction. The helper returned `FRONTEND-OK-5831` exactly | A helper knows only what its call contains, so every call must carry its full context |
| The helpers were read-only, and creating a shared task file was blocked during approval setup | Switched to inline handoffs, with the main agent passing findings directly | A handoff doesn't need a shared file |
| Some helper runs couldn't open the source | Had the main agent read the relevant files and supply short, labeled excerpts | Small, labeled evidence was enough to finish the trace |

**Runs that completed**

| Run | What it finished |
| --- | --- |
| `s1797102781024117` | The call test, which returned the exact marker |
| `s1797103613811543` | The backend comparison, on retry |
| `s1797103882486317` | The page and reload check, on retry |

## What the trace found

**No mismatch found in the reviewed source.**

### The upload

- The website sends `POST /api/v1/checks` as multipart with one `file` part. See [`api.ts`](../frontend/src/features/checks/api.ts).
- The [server route](../backend/src/modules/checks/routes.ts) accepts that shape.
- The response defines the fields the page uses.

For a two-row example, the trace predicted 2 total, 1 passed and 1 rejected, subject to validation. This was a prediction from the code, not the result of a real upload.

### After a reload

| Item | After a reload | Why |
| --- | --- | --- |
| Original file | Gone | The [checker page](../frontend/src/features/checks/Checker.tsx) keeps it in memory |
| Rejected-row details | Gone | They are part of the in-memory result |
| Downloads | Gone | They are built from the file and result |
| Total, passed and rejected counts | Can reappear | The page [fetches history again](../frontend/src/features/checks/useCheckHistory.ts). This needs the [check summary](../backend/src/modules/checks/repository.ts) to have been saved and to load |

The original file, row details and downloads can't be restored from the saved summary.

### A claim I narrowed

The README used to say that MongoDB *never* stores uploaded cells or the reason a row failed. The trace covered only the CSV check route, so that was broader than the evidence. The README now says what was checked: for CSV checks, MongoDB stores summary counts and rule version, not uploaded cells or row-level rejection details. This route's retry records store a request hash, IDs, and a marker indicating whether the summary was saved.

## What I checked

- I reviewed the visible helper calls and their run IDs.
- I checked that the request details were carried into the backend handoff.
- The statements about the app were compared with the source again before this was published.

## What this does not prove

- No live upload, browser reload or database write was tested.
- The trace was started by hand. It did not test an automatic Git trigger.
- It covered the CSV check route, not every route that keeps retry records.
- "No mismatch found" applies to the source that was reviewed. It does not mean the API passed an end-to-end test.

## A second use: checking the documents after each push

I also use Code0 for a recurring job. The **README Drift Reviewer** compares the project's documents with the code when I push. It reads and reports, but can't change the repository, so I decide what to do with each finding.

![Code0 settings for the README Drift Reviewer, with five completed runs listed under Recent runs, each labeled "pushed master"](agent_works/review_drift_reviewer_working.png)

*Five completed runs, each labeled "pushed master".*

It noticed that the demo video was missing and that the privacy section was incomplete. Both are corrected.

## What I took from this

- **Give each agent one job.** A narrow question is easier to check than "review the app".
- **Pass on evidence, not summaries.** The backend helper checked the actual request.
- **Limit what agents can do.** Read-only helpers could investigate without risking the code.
- **Claim only what was checked.** A source trace is useful, but it is not a test.

## Related documents

- [All the agents I used, and what I was accountable for](../README.md#how-i-used-ai-agents)
- [API contract audit](agents_op/api-contract-auditor.md): every API route, by a separate agent
- [Sign-out fix](sign-out-fix.md): a bug the agents found, and how it was fixed
