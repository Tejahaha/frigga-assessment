# Sign-out bug: cause, fix and checks

Fixed on 13 December 2026. Found by the Tester and Bug Hunter agents, and also flagged by the API Contract Auditor.

## In short

If you clicked **Sign out** while the app was renewing your session, you could end up signed in again. The app now ignores a renewal that finishes after the session has changed, and sign-out waits for a running renewal before it ends the session on the server.

## Background

A signed-in browser holds two things:

| Item | Lifetime | Where it lives |
| --- | --- | --- |
| Access token | 15 minutes | In the page's memory |
| Refresh token | 7 days | In a cookie that page scripts can't read |

When the server answers 401, the app sends the refresh token and gets a new pair. This is a **refresh**. Each refresh replaces the old refresh token with a new one.

## What went wrong

### 1. A late refresh undid sign-out

| Step | What happened |
| --- | --- |
| 1 | The app sent a refresh request |
| 2 | The user signed out, and the app cleared the session |
| 3 | The refresh answer arrived late |
| 4 | The app saved it without checking, so the user was signed in again |

The same gap had two other effects. A late refresh could replace a newer sign-in, and a late *failed* refresh could end one.

The Bug Hunter's earlier test showed that the server still accepted the restored access token. Ordinary sign-out deletes the refresh tokens but doesn't cancel an access token that was already issued.

### 2. Sign-out and refresh could overlap on the server

A refresh retires the old token and then saves the new one. If sign-out deleted the session's tokens between those two steps, the new token was saved afterwards and survived. Reloading the page could then sign the user back in.

This second case was found by reading the code. It was not reproduced.

### Impact

On a shared computer, someone could leave believing they had signed out. The bug restored the user's own session only. It did not give one account access to another.

## The fix

The main change is in [`client.ts`](../frontend/src/shared/api/client.ts).

| Change | What it does |
| --- | --- |
| `sessionRevision` | A counter that goes up whenever the session changes |
| Check in `refreshSession()` | Remembers the counter at the start. If it has changed by the end, the result is dropped, whether the refresh succeeded or failed |
| `endSession()` | Waits for a running refresh, asks the server to sign out, then clears the session in the browser, even if the request fails |
| `withSessionLock()` | Makes refresh and sign-out take turns, including across tabs, using the browser's Web Locks |

[`AuthContext.tsx`](../frontend/src/features/auth/AuthContext.tsx) now calls `endSession()` when the user signs out. The server code did not change.

"Sign out everywhere", changing a password and deleting an account don't use `endSession()`. The counter still protects them from a late refresh.

## How it was checked

Nine scenarios ran the real `client.ts` against a fake server:

| Scenario | Before | After |
| --- | --- | --- |
| A late refresh can't undo sign-out | Failed | Passed |
| A late refresh can't replace a newer sign-in | Failed | Passed |
| A late failed refresh can't end a newer sign-in | Failed | Passed |
| A normal refresh still signs in | Passed | Passed |
| A failed refresh still signs out | Passed | Passed |
| A 401 refreshes once, then retries with the new token | Passed | Passed |
| Sign-out waits for a running refresh, with Web Locks | Not available | Passed |
| Sign-out waits for a running refresh, without Web Locks | Not available | Passed |
| `endSession()` clears the session when the server can't be reached | Not available | Passed |

"Not available" means the scenario tests `endSession()`, which did not exist before the fix.

**In a real browser, with fake server answers:** Sign out was clicked while a refresh was held back. The refresh finished first, then the sign-out request was sent, and the page stayed signed out.

`npm run verify` passed in `frontend/`.

**Not checked:** a real account, the live database, or two tabs signing out and refreshing at once. The scenario script was temporary and is not in the repository, because this version leaves out automated tests.

## Limits that remain

- Sign-out waits for a running refresh, so a stuck connection delays it.
- In a browser without Web Locks, the waiting works within one tab only.
- An access token that was already issued stays valid on the server for up to 15 minutes after an ordinary sign-out. The app forgets it. **Sign out everywhere** cancels it immediately.

## Related documents

- [Bug investigation](agents_op/bugs.md): the original report and reproduction
- [Test investigation](agents_op/tester.md): the test that first showed the bug
- [Design decisions](DESIGN-DECISIONS.md#sessions-15-minute-access-jwt-in-memory-and-a-7-day-rotating-refresh-cookie): how sessions work
