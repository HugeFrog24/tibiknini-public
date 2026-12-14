# 320 CSS pixel reflow audit — 15 December 2026

The earlier 400% Chrome pass used a 427 CSS pixel wide content viewport. This
follow-up tested an actual 320 CSS pixel viewport in headless Chrome against
isolated dev Compose stacks with host bind-mounted PostgreSQL, config, media,
and Mailpit data. One stack was configured through the browser at 320px;
another supplied a fresh setup flow. A third, fresh stack passed the targeted
release-runner probes. All used loopback HTTP, no live host, and no paid
service. The 320px width corresponds to the [WCAG reflow target](https://www.w3.org/WAI/WCAG22/Understanding/reflow).

## Findings and fixes

- The four-step setup indicator widened the page from 320px to 372px on every
  setup step. At narrow widths it now shows the current step count and a labeled
  progress bar. The browser completed Database, Admin, Site, and optional Email
  steps at 320px; each step's document width remained 320px.
- The registration stepper widened the page to 502px. It now uses a compact
  progress indicator at narrow widths. A browser advanced through all four
  steps, submitted a disposable registration, and reached the success panel;
  each step remained 320px wide.
- The profile settings image and cards stayed side by side, widening the page
  to 324px and squeezing the cards. They now stack on narrow viewports. The
  entire settings page and its site forms fit within 320px.
- The post editor's Draft checkbox label extended 11px beyond the left edge.
  Removing its negative margin keeps the whole control in the viewport.

The configured browser sweep covered home, blog, login, registration, password
reset, contact, policy pages, post editor, settings, notifications and
preferences, online users, contact inbox, admin, 404, navigation drawer, and
notification popover. None had document or body horizontal overflow after the
fixes. At 320x256 CSS pixels, the notification, password, and account deletion
dialogs retained their controls; the two settings dialogs scrolled their
fields into view when activated. A forced application 500 also fit 320px with
header and footer. Its disposable `blog_blogpost` table was restored and
verified immediately after the check.

`scripts/e2e_reflow_320.mjs` is a repeatable, bind-root-guarded browser probe.
The local release runner checks the first setup step before configuring a
fresh stack and runs the configured route probe with synthetic users after
setup. The probe checks the actual CSS viewport and document widths, required
controls, navigation, and short-height dialog interaction; it cleans up its
fixtures. A full wizard and forced 500 remain focused manual checks because
they deliberately change setup or database state. The browser pass does not
claim every possible content string or browser is reflow-safe.

The production frontend build and containerized `npm run typecheck` passed.
All three Compose projects were stopped without volume deletion; PostgreSQL
reported a clean shutdown for each bind directory, and the bind data was
retained.
