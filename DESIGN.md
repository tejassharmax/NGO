---
name: Ayusha Health (public landing page)
description: The family health card that fills itself in. Scope is the public page at / only; the signed-in app keeps its own system in DESIGN_SYSTEM.md.
colors:
  cover-green: "#14573b"
  cover-deep: "#0d3f2a"
  cover-ink: "#f2f7ef"
  cover-soft: "#b8d3c2"
  card-stock: "#e4eee0"
  card-cell: "#d6e5d1"
  rule-green: "#246b49"
  ink: "#10261b"
  ink-soft: "#3b5747"
  chart-yellow: "#f2c230"
  chart-yellow-deep: "#dfae18"
  chart-orange: "#ec8a2e"
  chart-red: "#d64a3c"
  chart-green: "#4fae6c"
  stamp-violet: "#5b3d9e"
  paper-white: "#ffffff"
  register-paper: "#fbfdf9"
  app-blue: "#2563eb"
  app-line: "#e5e7eb"
  app-muted: "#6b7280"
typography:
  display:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(46px, 6.3vw, 96px)"
    fontWeight: 800
    lineHeight: 0.94
    letterSpacing: "-0.035em"
    fontVariation: "'wdth' 112"
  headline:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(32px, 3.6vw, 54px)"
    fontWeight: 760
    lineHeight: 1
    letterSpacing: "-0.03em"
    fontVariation: "'wdth' 110"
  title:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1
    fontVariation: "'wdth' 112"
  body:
    fontFamily: "Hind, Segoe UI, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.01em"
    fontVariation: "'wdth' 90"
  stamp:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "0.1em"
    fontVariation: "'wdth' 78"
  app-ui:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
rounded:
  paper: "4px"
  card: "6px"
  button: "8px"
  stamp: "8px"
  frame: "10px"
  app-window: "14px"
spacing:
  grid: "32px"
  cover-inset: "14px"
  frame-inset: "7px"
  gutter: "clamp(20px, 4vw, 56px)"
  step-gap: "clamp(72px, 9vw, 128px)"
  content-max: "1320px"
components:
  button-google:
    backgroundColor: "{colors.chart-yellow}"
    textColor: "{colors.ink}"
    rounded: "{rounded.button}"
    padding: "0 22px 0 10px"
    height: "56px"
  button-google-hover:
    backgroundColor: "{colors.chart-yellow-deep}"
  button-cover-signin:
    textColor: "{colors.cover-ink}"
    rounded: "{rounded.card}"
    padding: "10px 16px"
  card-form:
    backgroundColor: "{colors.card-stock}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "22px 24px 18px"
  src-stamp:
    textColor: "{colors.stamp-violet}"
    typography: "{typography.stamp}"
    rounded: "{rounded.stamp}"
    padding: "7px 12px 6px"
  schedule-tab:
    textColor: "{colors.ink-soft}"
    padding: "12px 16px"
  schedule-tab-active:
    backgroundColor: "{colors.chart-yellow}"
    textColor: "{colors.ink}"
  register-head:
    backgroundColor: "{colors.rule-green}"
    textColor: "{colors.cover-ink}"
    padding: "16px 20px"
  app-window:
    backgroundColor: "{colors.paper-white}"
    rounded: "{rounded.app-window}"
---

# Design System: Ayusha Health (public landing page)

**Scope.** This file governs only the public landing surface: `public/home.html`, `assets/home/home.css`, `assets/home/home.js` and `assets/home/fonts`. The signed-in app (Manrope, `#2563EB` primary, its own components) is governed by `DESIGN_SYSTEM.md` and does not inherit anything here. Where the landing page shows the app, it reproduces the app's own look inside an app window rather than restyling it.

## Overview

**Creative North Star: "The Family Health Card"**

The page is the printed health card an Indian family keeps for a child: a deep green cover, pale green card stock inside ruled in green ink, growth-chart band colours, and violet rubber-stamp ink for dates and sources. Titles are set like the card's printed heading in an expanded heavy grotesque; running text is an Indian text face. Everything sits on a strict 32px ruled grid, and tables use tabular figures.

The page reads as one object. The cover owns the first viewport, hinges open on scroll into the inside spread, the inside shows paper on the left and the real app on the right, and the back of the card carries the dense print (Google access disclosure, footer). Density is printed-form density: ruled rows, captions, small labels, no decorative filler.

Proof is always the real thing with sample data, labelled as sample. The app window shows only views the app actually has.

**Key Characteristics:**
- Two-surface world: green cover (cover, back) and pale card stock (inside, homes).
- Double-rule frame on cover surfaces; solid 2px green rules on card surfaces.
- Expanded Archivo display, Hind body, Manrope only inside the app window.
- Violet stamp ink is the only marking colour for provenance (dates, "Read from", "Written to").
- Paper object left, app window right, one stamp per step.
- Works complete and static without JS; motion is progressive enhancement.

## Colors

A printed-card palette: one deep green and its card stock, growth-chart band colours as the only other fields, and violet stamp ink.

### Primary
- **Printed Card Green** (cover-green): the cover and the back of the card, owning whole regions edge to edge; also the browser theme colour.
- **Deep Cover Green** (cover-deep): the stroke inside the mark tile and the dimming veil over the spread while the cover opens.

### Secondary
- **Growth-Chart Yellow** (chart-yellow): the primary action fill (Sign in with Google), the active schedule tab, focus outlines on green, text selection, the skip link. Deepens to chart-yellow-deep on hover and as the "value landing now" field border.
- **Band Orange, Band Red, Band Green** (chart-orange, chart-red, chart-green): reserved for growth-chart bands and status meaning, used as pale tints inside the chart.

### Tertiary
- **Rubber-Stamp Violet** (stamp-violet): stamps, source stamps, ticks in the log and schedule, growth-chart data points, and the focus outline on card-stock surfaces.

### Neutral
- **Card Stock** (card-stock): the inside of the card, page background, card-form panel.
- **Card Cell** (card-cell): hover fill for ruled cells.
- **Rule Ink** (rule-green): every printed rule, table border, label and register header on card stock. Faint grid lines are this green at 7 to 13% alpha.
- **Card Ink** (ink) and **Soft Ink** (ink-soft): headings and body text on card stock.
- **Cover Ink** (cover-ink) and **Cover Soft** (cover-soft): headings and secondary text on green; frame rules are cover-ink at 34% alpha.
- **Paper White** (paper-white) and **Register Paper** (register-paper): loose paper objects (reports, sheets, chart) and the register panel.
- **App Blue, App Line, App Muted**: used only inside the app window, mirroring DESIGN_SYSTEM.md.

### Named Rules
**The Two Stocks Rule.** A page region is either cover green or card stock. No third region background, no gradient between them. Objects resting on a region (paper, app window, register) may be white.

**The Stamp Ink Rule.** Violet means provenance: where a value came from or went, and when. It never fills a button, heading or background.

**The App Keeps Its Blue Rule.** App blue appears only inside an app window. The card's own actions are yellow.

## Typography

**Display Font:** Archivo variable, expanded (with Helvetica Neue, Arial)
**Body Font:** Hind (with Segoe UI)
**App UI Font:** Manrope, only inside app windows and paper mock-ups

**Character:** A wide, heavy printed-title grotesque against a calm Indian text face; labels drop to a condensed width of the same family, the way a form's printed field names do.

### Hierarchy
- **Display** (800, clamp 46 to 96px, 0.94, width 112%, -0.035em): the cover headline (max 12ch) and the back-page close (clamp 42 to 88px).
- **Headline** (760 to 780, clamp 32 to 58px, 1.0, width 110%): step titles and the homes title.
- **Title** (700 to 750, 15 to 18px, width 108 to 112%): card-form head, register head, log caption, chart head, back-page column heads.
- **Body** (400, 18px desktop, 17px under 600px, 1.55): ledes and running text in ink-soft or cover-soft, max 44 to 46ch.
- **Label** (600, 13px, width 90%): printed field names (dt), register column heads (650, width 92%).
- **Stamp** (700, 10.5 to 12.5px, width 78%, 0.1em, uppercase): stamp text only, with the value line in mixed case at 15 to 20px.

### Named Rules
**The Printed Title Rule.** Every heading is Archivo with a width above 100%; body text is never Archivo.

**The Tabular Figures Rule.** Every number in a form, table, register, log or stamp uses tabular figures.

## Layout

The inside of the card is ruled: a 32px square grid of faint green lines (horizontal 13%, vertical 7% alpha) behind the spread. Content caps at 1320px with gutters of clamp(20px, 4vw, 56px).

- **Cover:** full viewport (100svh) green field, 14px inset (8px under 600px), then the frame. Inside: bar (mark left, nav right), body in a 7:5 split (6:5 at 1200px and up) with headline and actions left and the card-form right, issuer line under a dashed rule.
- **Steps:** each step is a ruled section. Text row on top (headline and paragraph side by side, 6:5, closed by a 2px rule), then paper (5) and app (7) below, with a fold crease between them. Steps are separated by clamp(72px, 9vw, 128px).
- **Homes:** 5:7 split, text and list left, register right (sticky at top 32px on desktop).
- **Back:** green field with the same frame, the close, then the print in two columns, then the issuer footer.

**Breakpoints:** 1200px enlarges the card-form and stamp; 1100px hides the cover's text links (Sign in stays); 900px stacks everything to one column, puts the app before the paper, drops the fold crease and the sticky register; 600px tightens insets, stacks the cover actions full width, and drops low-priority columns from the sheet and register.

**Scroll story (JS, at least 1000 by 640, motion allowed):** the stage pins for 100 + 80 + 130 per step + 40 vh; the cover hinges up and away over the first 80vh, then one step is shown at a time, and the schedule bar sits along the bottom of the spread.

## Elevation & Depth

Depth is physical paper: objects resting on card stock with soft, low, downward shadows. Cover surfaces are flat and get depth from the double rule.

### Shadow Vocabulary
- **Loose paper** (`box-shadow: 0 16px 30px -18px rgb(16 38 27 / 45%)` to `0 18px 36px -20px rgb(16 38 27 / 50%)`): report, sheets, growth chart.
- **Card-form panel** (`box-shadow: 0 24px 48px -24px rgb(0 0 0 / 55%)`): the pale form set into the green cover.
- **App window** (`box-shadow: 0 30px 60px -30px rgb(16 38 27 / 55%), 0 2px 6px rgb(16 38 27 / 6%)`): the largest lift on the page.
- **Primary button** (`box-shadow: 0 10px 24px -12px rgb(0 0 0 / 45%)`, hover `0 14px 28px -12px rgb(0 0 0 / 50%)`).

### Named Rules
**The Ink Is Flat Rule.** Printed things (rules, stamps, register, schedule, log) carry no shadow; only loose objects lift.

## Shapes

Printed-card geometry: square ruled cells and gently rounded card corners.

- Paper objects 4px; card-form, register and schedule 6px; buttons and stamps 8px; cover and back frames 10px; app window 14px. Pills (999px) and circular avatars appear only inside the app window.
- **Double rule:** a 1px border plus a 1px outline inset 7px, both cover-ink at 34%, on cover and back frames.
- **Rules:** 2px rule-green closes a section or heads a table; 1px at 25 to 35% alpha divides rows; dashed 1px divides the cover's issuer line and the back's close.
- **Stamps** rotate -5 to -8 degrees and multiply onto the surface. Loose sheets rotate -9 to 5 degrees. Nothing else is rotated.

## Components

### Sign in with Google (primary action)
Yellow printed block, confident and solid.
- **Shape:** 8px corners, 56px tall, padding 0 22px 0 10px; the Google logo sits on a 36px white tile with 6px corners.
- **Type:** Archivo 650, 17px, width 104%.
- **Hover:** yellow deepens, lifts 1px, shadow grows (0.2s, ease-out). **Active:** scale 0.98. **Focus:** 2px yellow outline, 3px offset.
- Used on the cover and the back; full width under 600px. The secondary path is a two-line text link ("Have an invite code?" with an underlined line), never a second button.

### Cover nav
Hind 500, 16px, cover-soft links turning cover-ink on hover; Sign in is an outlined 6px box (cover rule border, 10% ink fill on hover). Text links hide under 1100px.

### Card-form (cover member record)
The printed member record set into the cover. Card stock panel, 6px corners, the card-form shadow. Head in Archivo 700 rule-green over a 2px rule, with a tabular record number. Rows are a definition list: condensed Archivo labels in a 9.5em column (7.5em under 600px), Hind 600 values at 18px (21px at 1200px). A date stamp sits bottom right; a caption under it says the entry is sample data. With JS, values type in (28ms per character, 140ms between fields) and the stamp lands after.

### Step: paper and app pair
Each step pairs a paper object (left) with the app window (right), divided by a fold crease (a 16px soft vertical highlight). Paper objects: a pile of rotated report sheets, a lab report with a 3px dark red head rule, a WHO growth chart with band tints and violet points, a ruled log with violet ticks, a WhatsApp-style bubble. The app window is white, 14px corners, a title bar with the app mark, and app UI in Manrope with the app's own blue and greys. Under 900px the app comes first.

### Src-stamp (source stamp)
One per step, at the foot of the paper side, naming where the values came from or went ("Read from / 3 reports", "Written to / Blood Test Reports"). 2.5px violet border, 8px corners, translucent card-stock fill, uppercase condensed label over a mixed-case value, rotated -5 degrees, multiplied. It lands last in its step (scale 1.6 to 1, 0.4s ease-out).

### Schedule (step tabs)
Visible only in the scroll story. A five-cell ruled bar along the bottom of the spread: 2px rule-green border, 6px corners, cells divided by 1px rules. Each cell is Archivo 650 14px with an empty 22px check box. Active cell fills yellow; done cells get a violet stamped tick rotated -8 degrees; hover fills card-cell. Clicking scrolls to that step.

### Register (children's homes)
A printed register panel: register-paper fill, 2px rule-green border, 6px corners. Green head band with an Archivo title and tabular month; condensed column heads over a 2px rule; ruled rows and columns at 25% alpha; a sample-data caption. Sticky beside the homes list on desktop.

### Homes list
Ruled list, each row a bold Hind lead-in followed by plain ink-soft text, rows divided by 1px green rules at 35%.

### Motion
- One easing for everything: `cubic-bezier(0.22, 1, 0.36, 1)`.
- Beats: within a step, a source line highlights in yellow, then its value lands in the app one beat later; the stamp lands last.
- Step entry in the scroll story: headline settles up 10px (0.5s), paper and app feed in from the top with a clip reveal (0.6s, app 60ms later).
- Phones (under 1000 by 640): each step plays once when its app window is 30% in view, 260ms per beat.
- Reduced motion or no JS: every value, stamp and row is shown at once; all animation and transition is removed.

## Do's and Don'ts

### Do:
- **Do** keep every region on one of the two stocks: cover green with a double-rule frame, or card stock with green rules.
- **Do** set headings in expanded Archivo (width 108 to 112%) and body in Hind at 17 to 18px, max 46ch.
- **Do** use tabular figures for every number in forms, tables, logs, registers and stamps.
- **Do** mark provenance with a single violet stamp per step, rotated and multiplied, naming the source or destination.
- **Do** show proof as the real app UI with sample data, labelled "Sample ... not real data", and only views the app actually has.
- **Do** keep the page complete without JS and under reduced motion; motion only reveals what is already there.
- **Do** keep the Google access disclosure, privacy, terms and about links on the back of the card.

### Don't:
- **Don't** use app blue or Manrope outside an app window, and don't restyle the app window into the card's palette.
- **Don't** add gradient colour fills, glass, glowing orbs, or a third region background. Gradients appear only as drawn lines (the ruled grid, the fold crease, the pathologist's signature); white belongs to loose paper and app windows, not regions.
- **Don't** use violet for actions, headings or fills; it is stamp ink only.
- **Don't** put shadows on printed elements (rules, stamps, register, schedule); only loose paper and windows lift.
- **Don't** add invented statistics, testimonials or feature-card rows.
- **Don't** add small uppercase labels above headings; uppercase belongs to stamp text only.
