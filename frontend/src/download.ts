/** Saves `data` as a file in the browser via a temporary <a download> link. */
export function download(data: Blob | string, name: string) {
  const blob = typeof data === "string" ? new Blob([data], { type: "text/csv;charset=utf-8" }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads the 100-row fictional demo file (frontend/public/demo.csv). Throws if unavailable. */
export async function downloadDemo() {
  const response = await fetch("/demo.csv");
  if (!response.ok) throw new Error("Demo download unavailable.");
  download(await response.blob(), "preflight-demo.csv");
}
