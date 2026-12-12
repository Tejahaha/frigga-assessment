// Story mode: five sample CSVs, each proving one thing the product does. All people are fictional.
// stories.test.tsx runs every sample through the real rules, so this text cannot drift from the product.
export type StoryStep = {
  /** What to do, in one or two short sentences. */
  text: string;
  /** CSS selector of the part of the checker this step talks about. */
  target: string;
};
export type Story = {
  id: string;
  title: string;
  problem: string;
  fileName: string;
  /** `visitor` is the signed-in address, so a test email only ever reaches the person testing. */
  csv: (visitor: string) => string;
  steps: StoryStep[];
};

const RULES = 'section[aria-labelledby="step-1-title"]';
const REJECTED = 'section[aria-labelledby="step-2-title"]';
const FIXES = 'section[aria-labelledby="step-3-title"]';
const EXPORT = 'section[aria-labelledby="step-4-title"]';

const lines = (...rows: string[]) => rows.join("\n") + "\n";
const quoted = (cell: string) => `"${cell.replaceAll('"', '""')}"`;

export const stories: Story[] = [
  {
    id: "find",
    title: "Find the bad rows",
    problem: "A hiring import keeps failing and nobody knows which row broke it.",
    fileName: "hiring_import.csv",
    csv: () => lines(
      "Candidate Name,Email Address,Job,Applied On,Recruiter",
      "Priya Shah,priya.shah@northwind.test,Data Analyst,2026-11-03,A. Rao",
      "Lena Wirth,lena.wirth@northwind.test,HR Generalist,2026-11-05,A. Rao",
      "Daniel Okafor,daniel.okafor@northwind,Data Analyst,2026-11-04,M. Iyer",
      "Sam Lee,sam.lee@northwind.test,Designer,2026-11-06,M. Iyer",
      "Mia Torres,mia.torres@northwind.test,Designer,2026-11-06,A. Rao",
      "Priya Shah,priya.shah@northwind.test,Data Analyst,2026-11-03,A. Rao",
      "Omar Haddad,omar.haddad@northwind.test,Engineer,2026-11-07,M. Iyer",
      "Grace Kim,grace.kim@northwind.test,Engineer,2026-11-08,A. Rao",
      "Noah Berg,noah.berg@northwind.test,Engineer,2026-11-08",
      "Ines Costa,ines.costa@northwind.test,Recruiter,2026-11-09,M. Iyer",
      "Tom Novak,tom.novak@northwind.test,Recruiter,2026-11-10,A. Rao",
      "Aya Sato,aya.sato@northwind.test,Data Analyst,2026-11-11,M. Iyer",
    ),
    steps: [
      { target: ".counts", text: "We checked all 12 rows. 9 are fine and 3 would cause trouble." },
      { target: REJECTED, text: "Here are the 3 rejected rows and why: a broken email, a copy of record 2, and a row with a missing column. Try “Filter by reason”." },
      { target: ".rejected-download", text: "Press “Download rejected rows” to get only these 3, with the problem written next to each one. Send it to whoever can correct them." },
      { target: EXPORT, text: "In a hurry? “Go to export” under the counts jumps here. “Download CSV” gives you the 9 good rows." },
    ],
  },
  {
    id: "rules",
    title: "Set your own rules",
    problem: "The file looks fine, but your system refuses blank dates and repeated emails.",
    fileName: "applicants.csv",
    csv: () => lines(
      "Candidate Name,Email Address,Job,Applied On",
      "Priya Shah,priya.shah@northwind.test,Data Analyst,2026-11-03",
      "Lena Wirth,lena.wirth@northwind.test,HR Generalist,2026-11-05",
      "Daniel Okafor,daniel.okafor@northwind.test,Data Analyst,2026-11-04",
      "Mia Torres,mia.torres@northwind.test,Designer,2026-11-06",
      "Sam Lee,sam.lee@northwind.test,Designer,",
      "Omar Haddad,omar.haddad@northwind.test,Engineer,2026-11-07",
      "Grace Kim,grace.kim@northwind.test,Engineer,2026-11-08",
      "Priya Shah,priya.shah@northwind.test,Product Analyst,2026-11-09",
      "Ines Costa,ines.costa@northwind.test,Recruiter,2026-11-09",
      "Tom Novak,tom.novak@northwind.test,Recruiter,2026-11-10",
    ),
    steps: [
      { target: ".counts", text: "All 10 rows pass, because we don’t know your system’s rules yet." },
      { target: RULES, text: "Switch on “Required” for Applied On and “Unique” for Email Address. The file is checked again each time." },
      { target: ".counts", text: "With both rules on, 2 rows are rejected: Sam has no date, and Priya’s email appears twice." },
      { target: ".rule-templates", text: "Name these rules, for example “Hiring import”, and press “Save template”. Next month, pick it and press “Apply”." },
    ],
  },
  {
    id: "fix",
    title: "Fix it safely",
    problem: "An export uses semicolons, day-first dates, a repeated row and blank cells.",
    fileName: "interviews_export.csv",
    csv: () => lines(
      "Candidate Name;Email Address;Interview Date;Recruiter",
      "Priya Shah;priya.shah@northwind.test;03/11/2026;A. Rao",
      "Lena Wirth;lena.wirth@northwind.test;05/11/2026;",
      "Daniel Okafor;daniel.okafor@northwind.test;04/11/2026;M. Iyer",
      "Priya Shah;priya.shah@northwind.test;03/11/2026;A. Rao",
      "Mia Torres;mia.torres@northwind.test;06/11/2026;A. Rao",
      "Sam Lee;sam.lee@northwind.test;06/11/2026;",
      "Omar Haddad;omar.haddad@northwind.test;07/11/2026;M. Iyer",
      "Grace Kim;grace.kim@northwind.test;09/11/2026;A. Rao",
      "Ines Costa;ines.costa@northwind.test;09/11/2026;M. Iyer",
      "Tom Novak;tom.novak@northwind.test;10/11/2026;A. Rao",
    ),
    steps: [
      { target: 'section[aria-labelledby="result-title"] > .app-card', text: "We read the semicolons for you. But is 03/11 the 3rd of November or March 11th? We ask instead of guessing, so the cleaned file waits." },
      { target: RULES, text: "For Interview Date, choose “Day/month/year”." },
      { target: FIXES, text: "Pick “Align dates”, press “Preview fix”, look at before and after, then “Apply”. Every date becomes year-month-day." },
      { target: FIXES, text: "Now do the same with “Remove duplicates” (entire row) and “Fill blanks” (Recruiter, for example “Unassigned”). “Undo last” takes back the latest fix." },
      { target: EXPORT, text: "Fixes only change a working copy. “Original CSV” still downloads your file exactly as it was." },
    ],
  },
  {
    id: "ask",
    title: "Ask for a missing detail",
    problem: "One person’s start date says “to be confirmed”. Only they know the answer.",
    fileName: "new_starters.csv",
    csv: (visitor) => lines(
      "Employee Name,Email Address,Job,Start Date",
      "Priya Shah,priya.shah@northwind.test,Data Analyst,2026-12-01",
      "Lena Wirth,lena.wirth@northwind.test,HR Generalist,2026-12-01",
      `Sam Lee,${quoted(visitor)},Designer,to be confirmed`,
      "Mia Torres,mia.torres@northwind.test,Designer,2026-12-08",
      "Omar Haddad,omar.haddad@northwind.test,Engineer,2026-12-08",
      "Grace Kim,grace.kim@northwind.test,Engineer,2026-12-08",
      "Daniel Okafor,daniel.okafor@northwind.test,Data Analyst,2026-12-15",
      "Ines Costa,ines.costa@northwind.test,Recruiter,2026-12-15",
      "Tom Novak,tom.novak@northwind.test,Recruiter,2026-12-15",
      "Aya Sato,aya.sato@northwind.test,Data Analyst,2027-01-05",
    ),
    steps: [
      { target: REJECTED, text: "Sam’s row is held back because “to be confirmed” is not a date. For this test, Sam’s email is your own address, so nobody else gets a message." },
      { target: REJECTED, text: "Press “Email” on Sam’s row. The message is already written. “Open draft in Gmail” lets you review and send it there." },
      { target: REJECTED, text: "Or send it without leaving AnyCSV: press “Email” again, “Connect Gmail” once, then “Send directly” and “Confirm send”. Check your inbox." },
    ],
  },
  {
    id: "send",
    title: "Send it onward",
    problem: "The data is ready, but spreadsheets like to turn 00123 into 123.",
    fileName: "staff_directory.csv",
    csv: () => lines(
      "Employee Code,Employee Name,Email Address,Phone",
      "00123,Priya Shah,priya.shah@northwind.test,+44 7700 900101",
      "00124,Lena Wirth,lena.wirth@northwind.test,+44 7700 900102",
      "00125,Daniel Okafor,daniel.okafor@northwind.test,+44 7700 900103",
      "00126,Mia Torres,mia.torres@northwind,+44 7700 900104",
      "00127,Sam Lee,sam.lee@northwind.test,+44 7700 900105",
      "00128,Omar Haddad,omar.haddad@northwind.test,+44 7700 900106",
      "00129,Grace Kim,grace.kim@northwind.test,+44 7700 900107",
      "00130,Ines Costa,ines.costa@northwind.test,+44 7700 900108",
      "00131,Tom Novak,tom.novak@northwind.test,+44 7700 900109",
      "00132,Aya Sato,aya.sato@northwind.test,+44 7700 900110",
    ),
    steps: [
      { target: ".source-choice", text: "Choose what to send: “Cleaned CSV” has the 9 good rows, “Original CSV” has all 10, unchanged." },
      { target: ".export-actions", text: "“Create Google Sheet” makes a new sheet in your Drive. Codes like 00123 keep their zeros." },
      { target: ".export-guides", text: "Using Excel, Airtable or Notion? Each button downloads the file and shows you where to click next." },
      { target: 'section[aria-labelledby="history-title"]', text: "Checks with at least one good row are listed here with date and counts. We save the numbers, never your rows." },
    ],
  },
];

export const findStory = (id: string | null) => stories.find((story) => story.id === id);
