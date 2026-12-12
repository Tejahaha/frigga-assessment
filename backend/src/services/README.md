# backend/src/services/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [email.ts](email.ts) | Settings, an optional test sink, then recipient, subject and body. | A SendEmail function that resolves when the transport/sink completes. | Use SMTP when configured; otherwise print locally or collect in the test sink. |
