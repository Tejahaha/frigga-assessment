// A path is a page. Navigation uses the History API; anchors still work as full loads.
import { useEffect, useState } from "react";

const EVENT = "preflight:navigate";
let workspaceInUse = false;

export function guardWorkspaceDeparture() {
  workspaceInUse = true;
  const guard = (event: BeforeUnloadEvent) => event.preventDefault();
  window.addEventListener("beforeunload", guard);
  return () => {
    workspaceInUse = false;
    window.removeEventListener("beforeunload", guard);
  };
}

export function canLeaveWorkspace() {
  return !workspaceInUse || window.confirm("Leave this check? This tab holds your working copy.");
}

export function navigate(to: string, replace = false) {
  if (replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
  window.dispatchEvent(new Event(EVENT));
  window.scrollTo(0, 0);
}

export function usePath() {
  const [path, setPath] = useState(() => location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    window.addEventListener("popstate", update);
    window.addEventListener(EVENT, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(EVENT, update);
    };
  }, []);
  return path;
}

/** Only same-site paths are allowed as a return target after login. */
export function safeNext(value: string | null, fallback = "/check") {
  return value && /^\/(?!\/)[\w\-/?=&%.#]*$/.test(value) ? value : fallback;
}
