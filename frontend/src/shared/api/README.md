# Browser API boundary

client.ts owns the in-memory access token, refresh/retry behavior, sign-out and job polling. A refresh that finishes after the session changed is dropped. routes.ts names public API paths. validation.ts formats field messages. Feature request functions and form schemas live with the feature using them. Backend responses remain authoritative.
