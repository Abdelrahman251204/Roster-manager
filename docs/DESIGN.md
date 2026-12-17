# Roster Manager — Design Brief (round 3, 2026-12-17)

Written after researching best-in-class references, at the owner's explicit
direction ("دور على محتوى بصري كويس جدا قبل ما تروح تعمل لي حاجة… شوف ال
best practice في النقاط اللي زي دي بتتعمل ازاي واعمل"). Previous two designs
were rejected; this brief is the acceptance bar. Implement to it consistently —
no ad-hoc per-screen styling.

## References studied

**Scheduling products**
- Connecteam — mobile-first frontline scheduling; colour-coded scheduler readable
  at a glance, availability/preferred hours submitted in-app, publish → employees
  see shifts on mobile. https://connecteam.com/online-employee-scheduling-apps/
- Deputy — visual scheduler: colour-coded weekly view, status indicators
  (published/open/conflict), team list with initials avatar + hours, insights
  panel, search. https://help.deputy.com/hc/en-au/articles/4688713423759-Schedule-overview
  and https://geekflare.com/software/best-employee-scheduling-software/
- When I Work — polished simple experience, fast setup/templates, availability
  tracking, publish in minutes. https://www.hrlineup.com/best-staff-scheduling-software/
- Cross-product lesson (2026 comparisons): mobile-first self-service
  (availability, requests) + colour coding + conflict flagging before publish is
  the baseline; manager grid is dense but structured, employee flow is minimal.

**Design systems**
- Material Design 3 navigation bar: 3–5 destinations only, icon + label always,
  active pill indicator, container spans full window width, equal-width
  segments, fixed positions (never scroll the destinations).
  https://m3.material.io/components/navigation-bar/guidelines ·
  https://m3.material.io/components/navigation-bar/specs
- Material 3 layout: 4px grid / 8px spacing steps, 16px phone side margin,
  48×48dp minimum touch targets with ≥8dp between targets, contrast ≥4.5:1.
- Apple HIG: 44×44pt targets, 16pt compact margins, safe areas respected,
  tab bar 3–5 peer destinations always visible, hierarchy via size/weight/
  position, content first and chrome lighter, backgrounds edge-to-edge while
  interactive content stays in safe area.
- Linear-level polish: restrained palette, one accent used functionally,
  luminance-graded surfaces in dark mode (not flat black), hairline borders,
  precise 4px spacing scale, swift purposeful micro-interactions.
  https://open-design.ai/plugins/design-system-linear-app/

**Arabic RTL**
- Mirror reading-order layout/navigation/progress/steppers; never mirror logos,
  clocks, media controls, or the inside of numbers/URLs/codes (LTR islands,
  `dir="ltr"` + bidi isolation). https://ottospace.co/guidelines/ ·
  https://dev.to/jubayer910/rtl-ui-design-for-arabic-apps-a-guide-for-uae-teams-3bfd
- Arabic type: no letter-spacing (breaks joining), line-height 1.6–1.9, body
  slightly larger than Latin equivalent, no faux italic/uppercase, real weights.
- Logical CSS properties only (`margin-inline-*`, `inset-inline-*`), direction
  set once on `<html dir="rtl">`, directional icons mirrored (back points
  right in RTL), Western digits kept LTR inside Arabic text (Egypt convention).

## Principles adopted

1. **One shell, full viewport.** Content column max 1120px, 16px phone margins,
   every card/control full column width unless a deliberate grid. No half-width
   floating controls, no empty void: empty states are designed cards with icon,
   explanation, and a primary CTA.
2. **Navigation: 5 destinations max on phone** (Material/HIG), full-width fixed
   bar, equal segments, SVG icon + Arabic label, active pill indicator,
   safe-area padding. Secondary sections live in a "المزيد" sheet. Desktop gets
   a sticky tab rail with all sections.
3. **Colour = meaning.** One emerald accent for primary actions/active states.
   Shift colours are functional chips everywhere (Morning amber, Long blue,
   Night violet by default): legend cards, day cells, builder cells, counters.
   Status colours (ok/warn/bad) only for status. Dark mode = graded surfaces
   (#0b1110 bg → #131c19 card → #1a2621 raised) with hairline borders and a
   subtle accent glow — never flat black.
4. **Type scale (Arabic):** 28/24/20/17/15/13, line-height ≥1.6 body, headings
   weight 800, labels 600 muted, zero letter-spacing on Arabic.
5. **Spacing scale:** 4/8/12/16/20/24/32 only. Card padding 20 (16 phone),
   radius 20 cards / 14 controls / 999 chips, soft layered shadows light,
   border-led depth dark.
6. **Touch:** every tappable ≥48px height (44 absolute floor for dense grid
   cells), ≥8px gaps, primary action low/sticky on phone flows.
7. **Components:** cards with header row (title + badge/action), KPI tiles,
   progress bars (fill from inline-start), shift chips, badges, segmented
   controls, big number steppers (+/−) for wizard counts, bottom sheets,
   toasts, skeletons, designed empty/error states. Inline SVG icons only —
   no emoji as UI icons.
8. **Calendar/intake:** 7-column month grid, day cell = number + weekday +
   shift chip, weekend tint, picked ring in shift colour, full-day badge;
   sticky counters; day sheet with colour-coded choices incl. hours and
   "تاني يوم" for overnight Night.
9. **Builder grid:** sticky name column + header, colour-tinted cells with
   shift code, changed-cell outline, coverage strip per shift, initials
   avatar + name (Deputy pattern), unlisted badge inline.
10. **Wizard:** one question per step, progress indicator, big steppers,
    live total + derived-coverage explanation, finish screen with share link
    + copy/WhatsApp share. Advanced settings remain in ⚙️ afterwards.

## Screen map

- **Auth:** centred card, logo mark (SVG), segmented login/signup feel, help.
- **Rooms dashboard:** greeting header, search + sort, room cards (status badge,
  people, registered % progress, month, unlisted-pending badge), actions
  (open/share/duplicate/delete), create wizard entry.
- **Create wizard:** name → people (paste/upload/skip) → Morning/Long/Night
  steppers + total → review (derived coverage lines) → done + share link.
- **Room workspace:** header card (back, title, role/status badges, theme),
  share-link card (LTR URL box full width, action grid), month card (full-width
  select, month picker + create grid, designed no-month empty state), approvals
  / unlisted-review cards, 5-destination bottom nav + More sheet (phone),
  tab rail (desktop).
- **Dashboard tab:** KPI tiles, step checklist, feasibility, registration
  progress + not-registered reminder copy.
- **People:** search + filter (all/listed/unlisted/pending), person rows with
  avatar initials, badges (مش في القائمة), review actions (approve/merge/
  reject), edit code, export CSV.
- **Prefs/Builder:** legend + grid as above; builder shows unlisted-pending
  panel with explicit include toggle (default excluded, never silent).
- **Settings:** shift cards with colour spine, standard-shift quick add,
  grouped sections; archive/delete in danger zone with type-name confirm.
- **Public intake:** room hero, shift legend cards with hours, 3-step
  indicator, name autocomplete, explicit "اسمي مش موجود" path with similar-name
  suggestion, unlisted notice, month grid, sticky submit, edit-code success
  card.

## Screenshot defects → fixes (acceptance checklist)

- [x] Bottom nav spans full width, 5 equal destinations, safe-area aware.
- [x] No empty black void: designed empty states + full-width cards fill flow.
- [x] Share-link row: full-width URL box + aligned action grid, no truncation
      scatter.
- [x] Month controls: full-width card, aligned select/picker/button grid.
- [x] Consistent widths via one column + grid tokens.
- [x] Emoji nav icons replaced with inline SVG.
- [x] Header hierarchy: title + role/status badges + actions row.
- [x] Dark mode graded surfaces, not flat black.

## Verification honesty

No headless browser is available in this environment (checked: no
Chromium/Firefox/Playwright), so visual verification is: production build +
CSS/layout audit against this brief at phone/tablet/desktop breakpoints +
the owner's screenshot as the defect checklist. Final visual judgement is the
owner's phone; any screen he flags gets iterated.
