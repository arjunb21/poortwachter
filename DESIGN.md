---
name: Poortwachter dashboard
description: The station hall of a Dutch AI gateway; sign-yellow wayfinding over white panels, and a deep-blue departure board of redacted requests.
colors:
  sign-yellow: "#ffc917"
  sign-yellow-deep: "#f2b700"
  station-ink: "#0c1a3a"
  station-ink-raised: "#1d2d55"
  ink-secondary: "#34405c"
  ink-tertiary: "#56627d"
  hall-ground: "#eef1f5"
  panel-white: "#ffffff"
  rule: "#d6dce5"
  rule-strong: "#b9c2d0"
  bar-past: "#7d889c"
  meter-track: "#e4e9f0"
  table-row-hover: "#f6f8fb"
  board-blue: "#0b2a6f"
  board-row: "#0e3079"
  board-rule: "#234591"
  board-text: "#ffffff"
  board-dim: "#bccbea"
  board-lit: "#1a4597"
  board-detail: "#082259"
  board-changed: "#15397f"
  board-failed: "#2c2a66"
  data-blue: "#1c3f94"
  state-ok: "#146c43"
  state-ok-tint: "#e6f3ec"
  state-warn: "#9a4508"
  state-warn-tint: "#fdf0e3"
  state-bad: "#b3261e"
  state-bad-tint: "#fbe9e7"
  board-state-ok: "#8fe0b4"
  board-state-warn: "#ffc58f"
  board-state-bad: "#ffb3ad"
typography:
  display:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
    fontFeature: "tnum, lnum"
  headline:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: 1.5
    letterSpacing: "-0.02em"
    fontFeature: "tnum, lnum"
  title:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
    fontFeature: "tnum, lnum"
  figure:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.25
    fontFeature: "tnum, lnum"
  body:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum, lnum"
  body-control:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.5
    fontFeature: "tnum, lnum"
  body-small:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum, lnum"
  status:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.5
    fontFeature: "tnum, lnum"
  tag:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: "0.02em"
    fontFeature: "tnum, lnum"
  label-caps:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: "0.06em"
    fontFeature: "tnum, lnum"
  flag-caps:
    fontFamily: "Fira Sans, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 700
    lineHeight: 1.5
    letterSpacing: "0.06em"
    fontFeature: "tnum, lnum"
  mono:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.875em"
    fontWeight: 400
rounded:
  pip: "1px"
  mark: "2px"
  control: "3px"
  panel: "6px"
spacing:
  hair: "0.125rem"
  2xs: "0.25rem"
  xs: "0.375rem"
  sm: "0.5rem"
  sm-plus: "0.625rem"
  md: "0.75rem"
  lg: "1rem"
  xl: "1.25rem"
  gap: "1.5rem"
  gap-compact: "1rem"
  2xl: "2rem"
components:
  sign-band:
    backgroundColor: "{colors.sign-yellow}"
    textColor: "{colors.station-ink}"
    height: "4rem"
    padding: "0 1.5rem"
  sign-band-link:
    textColor: "{colors.station-ink}"
    typography: "{typography.body-control}"
    rounded: "{rounded.control}"
    padding: "0.375rem 0.625rem"
  sign-band-link-hover:
    backgroundColor: "{colors.sign-yellow-deep}"
    textColor: "{colors.station-ink}"
  demo-mark:
    textColor: "{colors.station-ink}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.control}"
    padding: "0.1rem 0.45rem"
  inset:
    backgroundColor: "{colors.station-ink}"
    textColor: "{colors.panel-white}"
    rounded: "{rounded.control}"
    size: "2rem"
  inset-on-board:
    backgroundColor: "{colors.panel-white}"
    textColor: "{colors.board-blue}"
    rounded: "{rounded.control}"
    size: "2rem"
  button-quiet:
    textColor: "{colors.station-ink}"
    typography: "{typography.body-control}"
    rounded: "{rounded.control}"
    padding: "0.3rem 0.8rem"
    height: "2.25rem"
  button-quiet-hover:
    backgroundColor: "{colors.station-ink}"
    textColor: "{colors.sign-yellow}"
  button-primary:
    backgroundColor: "{colors.station-ink}"
    textColor: "{colors.panel-white}"
    typography: "{typography.body-control}"
    rounded: "{rounded.control}"
    padding: "0.3rem 1rem"
    height: "2.25rem"
  button-primary-hover:
    backgroundColor: "{colors.station-ink-raised}"
    textColor: "{colors.panel-white}"
  button-board:
    textColor: "{colors.board-text}"
    typography: "{typography.body-control}"
    rounded: "{rounded.control}"
    padding: "0.3rem 0.8rem"
    height: "2.25rem"
  button-board-hover:
    backgroundColor: "{colors.panel-white}"
    textColor: "{colors.board-blue}"
  month-select:
    backgroundColor: "{colors.panel-white}"
    textColor: "{colors.station-ink}"
    typography: "{typography.body-control}"
    rounded: "{rounded.control}"
    padding: "0.3rem 2rem 0.3rem 0.6rem"
    height: "2.25rem"
  token-input:
    backgroundColor: "{colors.panel-white}"
    textColor: "{colors.station-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0.55rem 0.7rem"
    width: "100%"
  panel:
    backgroundColor: "{colors.panel-white}"
    textColor: "{colors.station-ink}"
    rounded: "{rounded.panel}"
    padding: "1.25rem 1.5rem 1.5rem"
  signin-panel:
    backgroundColor: "{colors.panel-white}"
    textColor: "{colors.station-ink}"
    rounded: "{rounded.panel}"
    padding: "2rem"
    width: "28rem"
  error-banner:
    backgroundColor: "{colors.state-bad-tint}"
    textColor: "{colors.state-bad}"
    typography: "{typography.body-control}"
    rounded: "{rounded.control}"
    padding: "0.75rem 1rem"
  client-row:
    backgroundColor: "{colors.hall-ground}"
    textColor: "{colors.station-ink}"
    typography: "{typography.figure}"
    rounded: "{rounded.control}"
    padding: "0.625rem 0.75rem"
  client-row-warning:
    backgroundColor: "{colors.state-warn-tint}"
    textColor: "{colors.station-ink}"
  client-row-exceeded:
    backgroundColor: "{colors.state-bad}"
    textColor: "{colors.panel-white}"
  project-row:
    textColor: "{colors.ink-secondary}"
    padding: "0.125rem 0.75rem"
  budget-meter:
    backgroundColor: "{colors.meter-track}"
    rounded: "{rounded.mark}"
    height: "0.625rem"
  budget-meter-project:
    backgroundColor: "{colors.meter-track}"
    rounded: "{rounded.mark}"
    height: "0.375rem"
  budget-meter-fill:
    backgroundColor: "{colors.data-blue}"
    rounded: "{rounded.mark}"
  budget-meter-fill-warning:
    backgroundColor: "{colors.state-warn}"
  budget-meter-fill-exceeded:
    backgroundColor: "{colors.state-bad}"
  budget-warning-tick:
    backgroundColor: "{colors.station-ink}"
    width: "2px"
  budget-limit-tick:
    backgroundColor: "{colors.state-bad}"
    width: "3px"
  budget-overrun:
    backgroundColor: "{colors.station-ink}"
  status-ok:
    textColor: "{colors.state-ok}"
    typography: "{typography.status}"
  status-warning:
    textColor: "{colors.state-warn}"
    typography: "{typography.status}"
  status-exceeded:
    textColor: "{colors.state-bad}"
    typography: "{typography.status}"
  status-none:
    textColor: "{colors.ink-tertiary}"
    typography: "{typography.status}"
  pii-bar:
    backgroundColor: "{colors.meter-track}"
    rounded: "{rounded.mark}"
    height: "0.875rem"
  pii-bar-fill:
    backgroundColor: "{colors.data-blue}"
    rounded: "{rounded.mark}"
  history-bar:
    backgroundColor: "{colors.bar-past}"
    width: "3.5rem"
  history-bar-current:
    backgroundColor: "{colors.data-blue}"
  cost-table-header:
    textColor: "{colors.ink-secondary}"
    typography: "{typography.status}"
    padding: "0.5rem 0.75rem"
  cost-table-cell:
    textColor: "{colors.station-ink}"
    typography: "{typography.body}"
    padding: "0.5rem 0.75rem"
  departure-board:
    backgroundColor: "{colors.board-blue}"
    textColor: "{colors.board-text}"
    rounded: "{rounded.panel}"
    padding: "1.25rem 0 0.5rem"
  board-header:
    textColor: "{colors.board-dim}"
    typography: "{typography.label-caps}"
    padding: "0.5rem 0.75rem"
  board-row:
    textColor: "{colors.board-text}"
    typography: "{typography.body}"
    padding: "0.625rem 0.75rem"
  board-row-hover:
    backgroundColor: "{colors.board-row}"
  board-row-open:
    backgroundColor: "{colors.board-row}"
  board-row-changed:
    backgroundColor: "{colors.board-changed}"
  board-row-failed:
    backgroundColor: "{colors.board-failed}"
  board-row-new:
    backgroundColor: "{colors.board-lit}"
  platform-chip:
    backgroundColor: "{colors.panel-white}"
    textColor: "{colors.board-blue}"
    rounded: "{rounded.control}"
    padding: "0.1rem 0.5rem"
    height: "1.75rem"
  platform-chip-old:
    textColor: "{colors.board-dim}"
    rounded: "{rounded.control}"
    padding: "0.1rem 0.5rem"
    height: "1.75rem"
  removed-tag:
    textColor: "{colors.board-text}"
    typography: "{typography.tag}"
    rounded: "{rounded.mark}"
    padding: "0 0.3rem"
  new-badge:
    backgroundColor: "{colors.panel-white}"
    textColor: "{colors.board-blue}"
    typography: "{typography.flag-caps}"
    rounded: "{rounded.mark}"
    padding: "0.05rem 0.35rem"
  row-flag:
    textColor: "{colors.board-text}"
    typography: "{typography.flag-caps}"
  row-flag-failed:
    textColor: "{colors.board-state-bad}"
    typography: "{typography.flag-caps}"
  board-status-ok:
    textColor: "{colors.board-state-ok}"
    typography: "{typography.status}"
  board-status-warning:
    textColor: "{colors.board-state-warn}"
    typography: "{typography.status}"
  board-status-exceeded:
    textColor: "{colors.board-state-bad}"
    typography: "{typography.status}"
  request-detail:
    backgroundColor: "{colors.board-detail}"
    textColor: "{colors.board-text}"
    padding: "1.25rem 1.5rem 1.5rem 3rem"
  placeholder-highlight:
    backgroundColor: "{colors.panel-white}"
    textColor: "{colors.board-blue}"
    rounded: "{rounded.mark}"
    padding: "0 0.2rem"
---

# Design System: Poortwachter dashboard

## Overview

**Creative North Star: "The Station Hall"**

Every request a company sends to an AI model passes through Poortwachter before it leaves, so the dashboard is built as the hall of that junction. It borrows the visual system of Dutch rail and airport wayfinding: a saturated sign-yellow band that carries the name and the way around, ink-blue type, small ink squares that hold white pictograms, and white information panels standing on a cool light-grey floor. Below the panels hangs one deep station-blue departure board. Each recent request is a departure on it, and a provider failover reads as a platform change: the planned route struck through, the actual one beside it.

The register is an operations tool, quiet and exact. Density is high and the figures do the talking: every number is set in tabular lining figures, budget bars share one honest scale per client, and the only loud element on the page is a client that has gone over its budget, which turns into a reversed red plate. State is never carried by colour alone; each state has its words and a small square marker. Nothing flashes. A changed or new row holds its highlight until someone has looked.

The direction explicitly refused the category default for this kind of product: a dark grid of KPI cards with one neon accent. The hall is light, the board is the single dark surface, and yellow belongs to the signs, not to the data.

**Key Characteristics:**
- Sign-yellow band (4rem, sticky) with a 2px ink rule beneath; yellow is for wayfinding only.
- White panels with a 1px cool rule on a light-grey ground; flat, no shadows anywhere.
- Fira Sans, self-hosted, with tabular lining figures on every element.
- One deep-blue departure board as the signature, with platform chips and held highlights.
- State colours always travel with text and a square marker.
- Exact values only, written as text from the API; placeholders like [PERSOON_1] are shown, real personal data never is.

## Colors

A wayfinding palette: one signal yellow and a family of ink and station blues, with three state hues that never appear without their words.

### Primary
- **Sign Yellow** (#ffc917): the shell. Fills the sticky top band that carries the product name, the section links and the tools; also the text-selection highlight, the focus ring on the dark board (where an ink ring would vanish), the arrow in the favicon, and the text of a quiet button on hover. It never fills a bar, a figure, a status or any other piece of data.
- **Deep Sign Yellow** (#f2b700): hover fill for the section links inside the band. Nothing else.

### Secondary
- **Station Blue** (#0b2a6f): the departure board. The one dark surface of the system, holding white tabular rows (#ffffff on it reads 13.3:1). Its family carries the board's row states:
  - **Board Row** (#0e3079): hovered row and an opened row.
  - **Board Rule** (#234591): 1px dividers between departures.
  - **Lit Row** (#1a4597): a departure that is new since the last refresh, held until hovered or focused.
  - **Changed Row** (#15397f): a platform change (failover), held for as long as the row is on the board.
  - **Failed Row** (#2c2a66): a departure that never left, tinted from the board's blue towards violet-red.
  - **Detail Well** (#082259): the opened request detail, one step darker than the board.
  - **Board Dim** (#bccbea): secondary text, column headers and the struck-through old platform (8.2:1 on the board).

### Tertiary
- **Data Blue** (#1c3f94): the one colour for quantities. Budget fills within budget, personal-data bars, and the current month's history bar. It is darker and calmer than the board so data and wayfinding never blur.

### Neutral
- **Station Ink** (#0c1a3a): body text, the 2px rules under the band and under table headers, the inset squares, borders of controls, the warning tick and the overrun segment of a meter, and the focus ring on light surfaces.
- **Raised Ink** (#1d2d55): hover fill of the primary button.
- **Ink Secondary** (#34405c): project rows, table headers, the "Updated" time on the band (6.7:1 on yellow).
- **Ink Tertiary** (#56627d): notes under headings, the "No own budget" status, zero counts, history month labels (6.1:1 on white).
- **Hall Ground** (#eef1f5): the page floor, and the background of a client row within budget.
- **Panel White** (#ffffff): panels, the sign-in form, fields, the platform chip, the placeholder highlight.
- **Rule** (#d6dce5): 1px panel borders and table row dividers.
- **Strong Rule** (#b9c2d0): the scrollbar thumb and other strong hairlines.
- **Past Bar** (#7d889c): previous months in the six-month history (3.6:1 on white, above the 3:1 needed for graphics).
- **Meter Track** (#e4e9f0): the empty part of every bar, and the loading shimmer.
- **Row Hover** (#f6f8fb): hovered row in the cost table.

### State
- **OK Green** (#146c43) with **OK Tint** (#e6f3ec): "Within budget", "Delivered". On the board it lightens to **Board OK** (#8fe0b4).
- **Warning Rust** (#9a4508) with **Warning Tint** (#fdf0e3): "Warning · 85%", rate limits and rejected requests; the tint is the background of a client row in warning. On the board: **Board Warning** (#ffc58f).
- **Over-budget Red** (#b3261e) with **Error Tint** (#fbe9e7): "Over budget · 108%", the limit tick, the reversed plate, error counts, the load-error banner and an invalid token field. On the board: **Board Red** (#ffb3ad), also used for the "Not delivered" flag.

### Named Rules
**The Wayfinding-Only Yellow Rule.** Sign yellow marks the shell, the way around and where you are (band, selection, focus on the board). It is never a data colour: no yellow bar, figure, status or highlight of a value.

**The Text-and-Marker Rule.** A state colour never stands alone. Every status is a word ("Warning · 85%", "Over budget", "Platform change") with a 0.6rem square marker in the same colour; "No own budget" uses a hollow square.

**The One Plate Rule.** Only the single most urgent fact, a client over its budget, is reversed onto a solid red plate with white text. Warnings get a tint, not a plate.

## Typography

**Display Font:** Fira Sans (with system-ui, -apple-system, Segoe UI, sans-serif)
**Body Font:** Fira Sans, same stack; one family at weights 400, 500, 600 and 700, self-hosted as WOFF2 (Latin and Latin Extended) under the SIL Open Font License.
**Label/Mono Font:** ui-monospace, SF Mono, Menlo, Consolas for inline code only (the admin-token variable, the CLI hint on the empty board).

**Character:** A humanist sans with the open, legible shapes of public signage, used as one voice at four weights. Figures are tabular and lining everywhere, so columns of money and counts align without extra work.

### Hierarchy
- **Display** (700, 1.75rem, 1.2, -0.02em): the sign-in title "Open the dashboard" only.
- **Headline** (700, 1.375rem, -0.02em): the product name on the band; drops to 1.125rem at 560px.
- **Title** (700, 1.125rem, 1.2, -0.01em): panel and board headings, balanced wrapping.
- **Figure** (700, 1.125rem, 1.25): the big readable values inside a section: client names, personal-data counts, departure times.
- **Body** (400, 0.9375rem, 1.5): base text and table cells; detail messages run at 1.55 with a 75ch maximum.
- **Body Control** (600, 0.9375rem): buttons, section links, the month select, field labels.
- **Body Small** (400, 0.8125rem): notes under headings, the panel foot (62ch), the facts list in a request detail.
- **Status** (600, 0.8125rem): status labels and cost-table headers.
- **Tag** (600, 0.75rem, 0.02em): the removed-type tags on the board; the personal-data placeholder names in the side panel use 700 at 0.8125rem.
- **Label Caps** (600, 0.75rem, 0.06em, uppercase): board column headers and the headings inside a request detail; the demo marker uses the same size at 700.
- **Flag Caps** (700, 0.6875rem, 0.06em, uppercase): the "Platform change" and "Not delivered" row flags and the "New" badge.

### Named Rules
**The Tabular Figures Rule.** `font-variant-numeric: tabular-nums lining-nums` is set on the body and inherited by everything. Never set proportional or old-style figures on a value.

**The One Family Rule.** All text is Fira Sans at 400 to 700; hierarchy comes from size, weight and case, not from a second face. Monospace appears only for literal code.

## Layout

The page is a centred column with a maximum width of 88rem and a 1.5rem gutter (the `--gap` token, 1rem at 560px). Under the sticky 4rem band, a 12-column grid with 1.5rem gaps places Budgets across 7 columns and Personal data removed across 5, then Cost by project across all 12. The departure board follows as a full-width block 1.5rem below the grid, and a small footer note closes the page. Anchor jumps from the band land 5.5rem below the top (`scroll-padding-top`) so headings clear the sticky band.

Inside the budget panel each client is its own grid, `minmax(10rem, 1.5fr) 10rem minmax(6rem, 2fr) 10.5rem` (name, amount, meter, status), and its project rows use subgrid so every meter starts at the same x. Projects sit indented by 1rem beneath their client. Personal-data rows are a three-column grid (9.5rem label, bar, 3.5rem count). The six-month history sits at the right of the cost panel's header: six 3.5rem columns, 5.5rem tall, each with its value above and the month below.

Spacing works in small steps: 0.25, 0.375, 0.5, 0.625, 0.75, 1, 1.25, 1.5 and 2rem. Panels pad 1.25rem 1.5rem 1.5rem (1rem at 560px); table cells 0.5rem 0.75rem; board cells 0.625rem 0.75rem with 1.5rem at the outer edges.

Responsive behaviour, all on `max-width` queries:
- **1100px:** Budgets and Personal data each take the full 12 columns.
- **860px:** the band wraps; the section links move to their own scrollable row. Client rows reflow to name and status on one line, the meter full width, the amount left-aligned below. The model and token columns hide. The request detail becomes one column. The board drops its table header (kept for screen readers) and each departure becomes a card on a four-column grid (`8.5rem | 1fr | 1fr | auto`): time and flag on the left, client and route in the middle, removed tags beside them, status and cost on the right.
- **560px:** the band becomes three rows (brand, demo marker and update time; month select, Refresh and Sign out; then the section links), Refresh shows its icon only, the history bars stretch to the full width, the cost table drops its Requests and Errors columns, and each departure card stacks into two columns: time and status, then client, route, removed tags and cost.

## Elevation & Depth

The system is flat. There is no `box-shadow` anywhere. Depth comes from tone and rules: white panels with a 1px Rule border stand on the Hall Ground; the yellow band separates from the hall with a 2px ink rule and stays on top by being sticky (z-index 10); the departure board is the one dark surface, and its opened detail is one tonal step darker still. Inside the board, row state is shown by lightening or shifting the row's blue, never by lifting it.

### Named Rules
**The Flat Station Rule.** Signs and boards are flat. Separation is a rule line or a tonal step, never a shadow.

**The Held Highlight Rule.** A changed, failed or new row keeps its tint while it is on the board (a new row until it is hovered or focused). Highlights hold; they never flash or pulse.

## Shapes

Corners are small and functional, the radii of enamel signs and printed labels. Panels and the board use 6px. Controls, the inset pictogram squares, client rows, platform chips and the band's link hovers use 3px. Bars, tags, the placeholder highlight and the "New" badge use 2px. The status marker is a 0.6rem square with a 1px radius: square, not round, like a sign's indicator. Borders are structural and in ink: 2px on buttons, the select and the demo marker, 2px under the band and every table header, 1.5px on the struck-through platform chip, and 1px on panels and removed tags. Pictograms are drawn in a 24-unit SVG sprite with a 2.25 stroke, square caps and mitred joins, so arrows and chevrons have the hard ends of signage.

## Components

### Sign Band (Navigation)
The shell, a full-width Sign Yellow strip, 4rem high and sticky, closed by a 2px ink rule.
- **Contents:** the brand (an ink inset square with a white arrow, then "Poortwachter" in Headline), the demo-data marker when the data is synthetic, four in-page links (Budgets, Cost, Personal data, Requests), then right-aligned tools: month select, "Updated hh:mm" (a polite live region), Refresh and Sign out.
- **Links:** Body Control in ink, 0.375rem 0.625rem padding, 3px radius; hover fills Deep Sign Yellow over 160ms ease-out.
- **Demo marker:** "DEMO DATA" in 0.75rem bold caps with 0.06em tracking, ink text inside a 2px ink border, 3px radius, no fill. It sits right beside the brand so a screenshot can never be mistaken for real figures.
- **Signed out:** links and tools are hidden; only the brand remains.

### Buttons
- **Shape:** gently squared (3px), 2px ink border, minimum height 2.25rem, padding 0.3rem 0.8rem, Body Control weight, optional 1.05rem pictogram.
- **Quiet:** transparent with ink text, used on the band. Hover inverts to an ink fill with sign-yellow text (160ms ease-out on background and colour).
- **Primary:** ink fill, white text, 1rem inline padding; used once, for "Open dashboard". Hover goes to Raised Ink.
- **On the board:** transparent with white text and a Board Dim border; hover inverts to white with board-blue text; focus ring in Sign Yellow. Used for "Show earlier requests (30 more)" and its "Show fewer requests" counterpart; the board shows 20 departures before it.
- **Busy / disabled:** the Refresh icon spins (900ms linear) while `aria-busy` is set; disabled buttons drop to 50% opacity and lose their hover.

### Inputs / Fields
- **Month select:** white, 2px ink border, 3px radius, 600 weight, with a drawn ink chevron (two gradient triangles, so no image request); 2.25rem high. Full width at 560px.
- **Admin token field:** white, 2px Ink Tertiary border that darkens to ink on hover and focus (160ms), 3px radius, 0.55rem 0.7rem padding. An invalid entry turns the border Over-budget Red and writes the reason beneath in 0.8125rem red text (a reserved 1.5em line, so the form does not jump).
- **Focus (everywhere on light):** a 3px solid ink outline offset 2px; on the board the outline turns Sign Yellow.

### Cards / Containers
- **Panel:** white, 1px Rule border, 6px radius, padding 1.25rem 1.5rem 1.5rem, no shadow. The head holds an ink inset square with a pictogram, a Title heading and a Body Small note in Ink Tertiary indented 2.75rem to sit under the heading text.
- **Sign-in panel:** the same material at 28rem wide, 4rem from the top, 2rem padding; Display title, a short explanation, the token field and the primary button.
- **Error banner:** Error Tint fill, 2px red border, red 600-weight text, 3px radius, announced as an alert. It says what failed and that the page tries again every 30 seconds.

### Status Label (Chip)
- **Style:** Status type (0.8125rem, 600) in the state colour, preceded by a 0.6rem square marker in the same colour. "Within budget", "Warning · 85%", "Over budget · 108%"; "No own budget" in Ink Tertiary with a hollow square. On the board the same labels use the lighter board state colours ("Delivered", "Rate limited", "Failed", "Cancelled by app").

### Budget Meter (signature of the money side)
One client row and its projects, all drawn to the client's single scale: its budget, or what it spent if that is more.
- **Client row:** Hall Ground fill, 3px radius, client name in Figure type, amount as "**€34.07** of €40.00" (spent in bold ink, the rest in Ink Tertiary), then the meter, then the status label.
- **Meter:** a 0.625rem track (0.375rem for projects) in Meter Track with a Data Blue fill, 2px radius. The fill animates its width over 220ms on `cubic-bezier(0.16, 1, 0.3, 1)`.
- **Warning tick:** a 2px ink line standing 0.25rem above and below the track at the warning threshold.
- **Limit tick:** a 3px Over-budget Red line standing 0.3rem above and below the track. On a client row it appears only once spending passes the budget (the scale's end); on a project with its own budget it marks that budget on the client's scale.
- **Overrun segment:** spending past the limit is drawn as its own ink segment from the limit to the spent value, so the overrun reads as a length.
- **Warning:** the client row takes the Warning Tint; the fill turns Warning Rust.
- **Exceeded (the reversed plate):** the client row turns solid Over-budget Red with white text; the track becomes 30% white, the fill white, the warning tick 75% white, the limit a full-height white line, and the overrun segment stays ink.
- **Projects:** indented, Ink Secondary, the same scale; a project shows a state colour only if it has its own budget, otherwise it stays Data Blue with "No own budget".

### Personal-data Bars
- **Style:** a list of all eight types. Each row shows the placeholder name in brackets ("[PERSOON]", "[BSN]") in 700 weight over a plain-English description in Ink Tertiary, a 0.875rem Data Blue bar on the Meter Track scaled to the largest type, and the count in Figure type. A zero count drops to 500 weight in Ink Tertiary. A 2px ink rule introduces the "Total this month" line.

### Six-month History
- **Style:** six columns, the current month in Data Blue with its value and month label in bold ink, earlier months in Strong Rule with Ink Secondary values and Ink Tertiary month labels. Each value is printed above its bar in whole currency units ("€83"), each bar has a 2px minimum height and squared bottom corners (2px top radius). The figure has a hidden caption, and each column a full spoken label ("December 2026: €83.32").

### Cost Table
- **Style:** full-width, no outer border. Headers are buttons in Status type and Ink Secondary over a 2px ink rule; each carries a sort pictogram at 35% opacity, full opacity on the sorted column, and `aria-sort` names the direction. Text columns sort ascending first, number columns descending first. Cells pad 0.5rem 0.75rem over 1px Rule dividers; client names are 600 weight; numbers right-aligned; a non-zero error count is red and 600, a zero is Ink Tertiary. The footer total sits under a 2px ink rule in bold. Row hover is Row Hover.
- **Empty:** a sentence in Ink Secondary that names the month and says what makes a row appear.

### Departure Board (signature)
Recent requests as a station departure board on Station Blue, 6px radius, with a white inset square holding the departure pictogram.
- **Rows:** white text; the time is a chevron toggle in Figure type that opens the row's detail (`aria-expanded`, chevron rotates 90° over 200ms); a date appears under the time if the request is not from today. Client in 600 over project in Board Dim. Column headers in Label Caps, Board Dim, over a 2px white rule; 1px Board Rule between rows. Cost is shown to the cent ("< €0.01" below a cent); the exact amount lives in the detail.
- **Platform chip:** the provider that answered, as a white chip with board-blue bold text (1.75rem high, 3px radius), followed by the model in 0.75rem Board Dim.
- **Platform change:** each provider that did not answer comes first as a hollow chip with a 1.5px Board Dim border and a 2px line-through, then an arrow pictogram, then the white chip of the provider that did. The row takes the Changed Row tint and a "PLATFORM CHANGE" flag under the time.
- **Failed:** the row takes the Failed Row tint and a "NOT DELIVERED" flag in Board Red.
- **New:** a departure that arrived since the last refresh takes the Lit Row tint and a white "NEW" badge beside its status, held until the row is hovered or focused.
- **Removed:** one small outlined tag per type and count ("PERSOON 1", "BSN 1"), wrapping within 24rem; "None" in Board Dim when nothing was removed.
- **Cards at 860px and 560px:** see Layout; the column header is visually hidden and each departure keeps every field on screen.
- **Show earlier requests:** a board button below the 20th row reveals the rest of the 50 loaded.
- **Loading:** the empty body shimmers between Board Row and Lit Row.

### Request Detail with Placeholders
- **Style:** a full-width well in Detail Well under its row, two columns (3fr messages, 2fr facts; one column at 860px). Headings in Label Caps and Board Dim: "Sent to the provider", "Reply as stored", "Details", "Route". Messages show the role in bold Board Dim and the text with preserved line breaks at 1.55 line height, 75ch wide.
- **Placeholders:** every `[TYPE_n]` token (such as `[PERSOON_1]`) is wrapped as a white highlight with bold board-blue text and a 2px radius, cloned across line breaks, so the reader sees exactly what was taken off.
- **Facts:** a two-column definition list in Body Small (request id, endpoint, model asked, streaming, HTTP status, latency, tokens, exact cost); the route list shows failed attempts in Board Dim.

### Loading
Empty panels marked `aria-busy` show an 8rem block that shimmers from Meter Track to a lighter grey and back over 1.4s ease-in-out; the board's version uses its own blues.

## Do's and Don'ts

### Do:
- **Do** keep Sign Yellow (#ffc917) on the band, selection and on-board focus only; data uses Data Blue (#1c3f94) and the state hues.
- **Do** pair every state colour with its words and a 0.6rem square marker ("Warning · 85%", "Over budget · 108%", "Platform change").
- **Do** draw a client's row and all its project rows to one fixed scale, the budget or the spend if larger, so bars compare honestly; mark the warning threshold with a 2px ink tick and the limit with a 3px red one.
- **Do** reserve the reversed red plate for a client over its budget, and nothing else.
- **Do** show a failover as a platform change: the old provider as a struck-through hollow chip, an arrow, then the provider that answered as a white chip.
- **Do** hold a changed, failed or new row's tint while it is on the board instead of flashing it.
- **Do** write every value from the API with `textContent` (or text nodes); set bar geometry through the element's style properties from script, and keep all styling in app.css, because the Content Security Policy allows no inline style or script.
- **Do** set every figure in tabular lining numerals and right-align numeric columns.
- **Do** label synthetic data with the "DEMO DATA" marker on the band.
- **Do** respect reduced motion: under `prefers-reduced-motion: reduce` every transition is 0ms and every animation is off.
- **Do** keep motion short and functional: 160ms ease-out for hovers, 200ms ease-out for board rows, 220ms `cubic-bezier(0.16, 1, 0.3, 1)` for bar widths and the chevron.

### Don't:
- **Don't** build a dark grid of KPI cards with one neon accent; the hall is light and the board is the one dark surface.
- **Don't** use yellow for a bar, a value, a status or any highlight of data.
- **Don't** let colour alone carry a state, a change or an error.
- **Don't** scale a project's bar on its own budget; it is drawn on its client's scale, with its own budget shown as a limit tick.
- **Don't** add shadows; separate with a 1px rule, a 2px ink rule or a tonal step.
- **Don't** insert API text as HTML (`innerHTML` or similar), and never show raw personal data; only the stored placeholders.
- **Don't** load third-party fonts or scripts; Fira Sans is self-hosted with its licence beside it.
- **Don't** add a second typeface for display or labels.
