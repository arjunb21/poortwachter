---
version: 1
slug: "src-dashboard"
primary_target: "src/dashboard"
related_targets: []
---

# Surface brief: Poortwachter dashboard

Scope: the admin dashboard served by the gateway at /dashboard/. Mode: Operate.
Audience: the person running the gateway (IT lead, engineer, privacy officer) and portfolio reviewers looking at a screenshot.
Job: see what AI use cost per client and project this month, which budgets are near or over their limit, how many personal-data items were removed per type, and what the recent requests looked like as stored (redacted).
Constraints: read-only; vanilla HTML/CSS/JS with no build step; strict CSP (no inline script or style, self-hosted font); admin token entered in the page and kept in sessionStorage; English UI with the real Dutch placeholder labels (PERSOON, BSN...). Demo data is synthetic and labelled so.
Run note: built unattended (owner asked for autonomous work); the roll's assigned direction was taken without a decision page.

## Direction contract

THESIS: The gateway is a junction every request passes through before it leaves the company; the dashboard is its station hall, where signs tell you where the money went and the departure board shows each request as it left, with its personal data already taken off. Refuses the category default: a dark KPI-card grid with one neon accent.

OWN-WORLD: Dutch rail and airport wayfinding. A saturated sign-yellow band carries the shell and navigation, and yellow is used for wayfinding only, never for data. Ink-blue type and ink inset squares hold white pictograms. A humanist sans (Fira Sans, self-hosted) has tabular figures everywhere. Panels are white on a cool light grey, with one deep station-blue board. State colours carry text and a marker, never colour alone.

STORY: Within seconds the operator sees this month's spend per client against each budget, sees which one is in warning or over, sees how many names, BSNs and IBANs were removed, and can open any recent request to read exactly what was stored, placeholders and all. They believe the privacy claim because they can inspect it.

FIRST VIEWPORT: Full-width yellow sign band (64px): product name with an ink arrow square, in-page links (Budgets, Cost, Personal data, Requests), month select, "Updated hh:mm" with a Refresh button, Sign out. Below it, a 12-column grid. Budgets (7 cols) lists clients as rows: spend / budget, a bar with a warning tick, and a status label; projects are indented beneath, and an exceeded client goes onto a reversed red plate. Personal data removed (5 cols) shows all eight types as horizontal bars with counts. The top of "Cost by project" shows a six-month cost history. The departure board starts below the fold.

FORM: Grounded direction 4 of 7 (Dutch rail and airport wayfinding); seed:79b67bb75b66751f. Signature move: recent requests as a station departure board. On a deep-blue board with white tabular rows, the route column reads like a platform, and failover reads as a platform change: the planned provider struck through, the actual one beside it. A row new since the last refresh stays lit until noticed.
Raises: from the airport sign system (competitive), yellow is reserved for wayfinding and nothing else. From the boarding pass and gate board (competitive), a changed row holds its highlight instead of flashing. From the timetable slide rack (declined), only the single most urgent element (an exceeded budget) goes to a reversed plate. From the botanical folio (declined), all budget bars share one fixed scale per client, so rows compare honestly. Declined without a raise: the variable font specimen and the doujin catalog.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
