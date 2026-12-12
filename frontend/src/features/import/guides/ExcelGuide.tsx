// A picture-first walkthrough for opening the downloaded CSV in Excel, for people who have never
// used Excel. Each step shows a small drawing of the Excel screen with the thing to click glowing.
// Drawings are plain HTML boxes (styles in checker.css, .xl-*), so they scale and need no images.
import { useState } from "react";
import { Button } from "../../../shared/ui/arc/button/button.js";
import BrandIcon from "../../../shared/branding/BrandIcon.js";

/** The glowing spot the user should click. */
const Hot = ({ children }: { children: React.ReactNode }) => <span className="xl-hot">{children}</span>;

function Window({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="xl-window" aria-hidden="true">
      <div className="xl-titlebar"><BrandIcon brand="excel" size={14} /> {title}</div>
      <div className="xl-body">{children}</div>
    </div>
  );
}

function steps(fileName: string) {
  return [
    {
      say: <>Open <b>Excel</b> and click <b>Blank workbook</b>.</>,
      picture: (
        <Window title="Excel">
          <div className="xl-tiles">
            <Hot><span className="xl-tile">Blank workbook</span></Hot>
            <span className="xl-tile xl-dim">Templates</span>
            <span className="xl-tile xl-dim">Recent</span>
          </div>
        </Window>
      ),
    },
    {
      say: <>At the top, click the <b>Data</b> tab. Then click <b>From Text/CSV</b> on the left.</>,
      picture: (
        <Window title="Book1 - Excel">
          <div className="xl-tabs">
            <span>File</span><span>Home</span><span>Insert</span><Hot><span>Data</span></Hot><span>View</span>
          </div>
          <div className="xl-ribbon">
            <span className="xl-dim">Get Data</span>
            <Hot><span>From Text/CSV</span></Hot>
            <span className="xl-dim">From Web</span>
          </div>
          <div className="xl-grid" />
        </Window>
      ),
    },
    {
      say: <>A file window opens. Click <b>Downloads</b> on the left, click <b>{fileName}</b>, then click <b>Import</b>.</>,
      picture: (
        <Window title="Import Data">
          <div className="xl-files">
            <div className="xl-side"><span className="xl-dim">Desktop</span><Hot><span>Downloads</span></Hot><span className="xl-dim">Documents</span></div>
            <div className="xl-list"><Hot><span>{fileName}</span></Hot><span className="xl-dim">other-file.pdf</span></div>
          </div>
          <div className="xl-actions"><Hot><span className="xl-button">Import</span></Hot><span className="xl-button xl-dim">Cancel</span></div>
        </Window>
      ),
    },
    {
      say: <>A preview opens. Set the three boxes at the top: <b>File Origin</b> to <b>UTF-8</b>, <b>Delimiter</b> to <b>Comma</b>, and <b>Data Type Detection</b> to <b>Do not detect data types</b>. Then click <b>Load</b>.</>,
      picture: (
        <Window title={fileName}>
          <div className="xl-options">
            <label>File Origin <Hot><span className="xl-select">65001: Unicode (UTF-8) ▾</span></Hot></label>
            <label>Delimiter <Hot><span className="xl-select">Comma ▾</span></Hot></label>
            <label>Data Type Detection <Hot><span className="xl-select">Do not detect data types ▾</span></Hot></label>
          </div>
          <div className="xl-grid xl-grid-small" />
          <div className="xl-actions"><Hot><span className="xl-button">Load</span></Hot><span className="xl-button xl-dim">Transform Data</span></div>
        </Window>
      ),
    },
    {
      say: <>Done. Your rows appear as a table. To keep an Excel copy, click <b>File</b> → <b>Save As</b>.</>,
      picture: (
        <Window title="Book1 - Excel">
          <div className="xl-tabs"><span>File</span><span>Home</span><span>Insert</span><span>Data</span><span>View</span></div>
          <div className="xl-grid xl-grid-filled" />
        </Window>
      ),
    },
  ];
}

export default function ExcelGuide({ fileName, onClose }: { fileName: string; onClose: () => void }) {
  const all = steps(fileName);
  const [at, setAt] = useState(0);
  const step = all[at];
  return (
    <section aria-labelledby="excel-guide-title" className="xl-guide">
      <h4 id="excel-guide-title" className="flex items-center gap-2 font-medium">
        <BrandIcon brand="excel" /> Open it in Excel: step {at + 1} of {all.length}
      </h4>
      <ol className="xl-dots" aria-hidden="true">
        {all.map((_, i) => <li key={i} className={i === at ? "xl-dot-on" : i < at ? "xl-dot-done" : ""} />)}
      </ol>
      <div className="xl-step" key={at}>{step.picture}</div>
      <p className="xl-say" aria-live="polite">{step.say}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" aria-disabled={at === 0} onClick={() => setAt(at - 1)}>Back</Button>
        <Button variant="secondary" onClick={() => at === all.length - 1 ? onClose() : setAt(at + 1)}>{at === all.length - 1 ? "Done" : "Next step"}</Button>
        <Button variant="ghost" onClick={onClose}>Close guide</Button>
      </div>
      <p className="muted mt-3 text-sm">
        Why not just double-click the file? Excel then guesses each column and can turn 00123 into 123 or long numbers into 1.2E+15. With these steps every value arrives exactly as written.
      </p>
    </section>
  );
}
