# Responsive and keyboard accessibility pass

Tested 2026-12-14 against a disposable production Compose stack on loopback. The stack used a fresh host bind root and local Mailpit; no production host, paid service, or restored backup was involved.

## Coverage

| Area | Viewports and checks | Result |
| --- | --- | --- |
| First-run wizard | 375 × 812 and 1280 × 800; all four steps, keyboard input and navigation, screenshots | Completed without horizontal overflow. A transient toast contrast finding was fixed and rechecked with an immediate-toast scan. |
| Login and account recovery | 375 × 812 and 1280 × 800; login, forgot password, invalid reset link; valid email link and password reset on mobile | Keyboard flow completed through Mailpit; no horizontal overflow or axe findings. |
| Post editor | 320, 375, 768, 1024, and 1280px widths; title, content, draft checkbox, save, light and dark themes | Keyboard-created draft saved. No horizontal overflow or axe findings after fixes. |
| Navigation and notifications | Mobile drawer and notification panel; Tab order, Enter, Escape, focus restoration | Each link takes one Tab stop. Notification controls have accessible names and visible focus. |
| Error states | Authenticated and unauthenticated 404, forced application 500, and 502/504 gateway fallback at 320–1280px | Header and footer remained available. No horizontal overflow or axe findings after fixes. |

Scans used axe-core WCAG 2 A/AA and WCAG 2.1 A/AA tags in headless Chrome. Keyboard paths were exercised with Playwright, and mobile, tablet, desktop, dark mode, and focused-control screenshots were inspected. [Playwright's guidance](https://playwright.dev/docs/accessibility-testing) notes that automated scans do not replace manual accessibility testing; this pass does not claim screen-reader coverage.

## Issues corrected

- Desktop and drawer navigation nested buttons inside links, making each item two keyboard stops. Each is now one linked button, with `aria-current` on the active page.
- The signed-in navbar overflowed a 768px viewport. The full link row now appears at the large breakpoint, and smaller widths use the drawer.
- The active navbar tab mixed white text with a lightened blue background, giving a 3.88:1 contrast ratio. The active background now darkens the bar.
- The theme button had no accessible name and did nothing. It now toggles and persists the light/dark choice; both themes were scanned.
- Material UI icon buttons lacked visible keyboard focus. A two-tone focus ring now appears on focused buttons.
- The notification menu mixed arbitrary containers and controls under `role="menu"`; axe reported invalid children. It is now a popover with separate notification and delete buttons, named actions, and Escape focus restoration.
- The mobile post editor squeezed its heading and actions onto one row, and the accent color control was too narrow. The actions wrap below the heading on narrow screens, and the color field has a usable width.
- Top toast messages covered the sticky header. They now appear beneath it.
- Toast fade-in briefly made text fail contrast checks. The Snackbar now appears at full opacity.
- The reset form's password-strength bar had no accessible name, while its visible “Strong” label had low contrast. The bar is hidden from assistive technology and the text uses the theme's readable secondary color.

## Follow-up and remaining note

- A focused Windows Narrator pass and actual Chrome zoom checks at 200% and 400% are documented in [screenreader-zoom-audit.md](screenreader-zoom-audit.md).
- The gateway page uses its static `Tibiknini` brand while the application is unreachable; it cannot fetch the configured site title during an outage.

The disposable stack was shut down with `docker compose down` and no volume deletion. Its bind data was retained for review.
