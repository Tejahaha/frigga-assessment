export type Limit = Readonly<{ requests: number; windowMs: number }>;

/** Fixed window for one local server process. Expired identities are dropped on use. */
export function rateLimit({ requests, windowMs }: Limit) {
  const windows = new Map<string, { used: number; until: number }>();
  return (identity: string): boolean => {
    const now = Date.now();
    for (const [key, window] of windows) if (window.until <= now) windows.delete(key);
    const window = windows.get(identity) ?? { used: 0, until: now + windowMs };
    if (window.used >= requests) return false;
    window.used++;
    windows.set(identity, window);
    return true;
  };
}
