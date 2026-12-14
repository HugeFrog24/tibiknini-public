# Screen reader and browser zoom follow-up

Tested 2026-12-14 in maximized Chrome on Windows against two disposable production Compose instances. One had completed setup; the other had a fresh bind-mounted PostgreSQL cluster and untouched setup configuration. Chrome's own zoom indicator confirmed 200% and 400%. The 400% content viewport was about 427 CSS pixels wide.

## Coverage

| State | 200% | 400% |
| --- | --- | --- |
| Fresh first-run wizard | Database step, labeled fields, header and footer | Stepper, fields, Next action, footer, and policy-link redirect back to setup |
| Configured login and home | Login form and mobile navigation | Signed in with the keyboard; home heading wraps and account controls remain reachable |
| Blog and post editor | Blog, New Post, draft, Save, Cancel, title and content fields | Blog and editor, including tags, accent color, cover upload, and footer |
| Notifications and drawer | Both panels and their actions | Both panels, internal scrolling, long drawer links, Escape and focus return |
| Errors | Authenticated 404 and forced application 500 | Authenticated 404 and forced application 500, with header and footer |

Windows Narrator was running during the browser pass. Its visual reading focus moved through the login fields, wizard fields, editor, notification dialog, drawer, and error heading. Narrator's Speech Recap showed the exact announcement “heading level 1 Error 500 Our servers are having a rough day” for the forced error page. WASAPI loopback recordings also captured speech; a local Vosk transcription recognized the site document title, the password field as required, the editor title field, and notification actions including “Mark all as read” as a button. The small offline recognizer was inconsistent on longer phrases, so its output is not a word-for-word announcement transcript. Chrome's accessibility tree supplied a second check for headings, form labels, button names, dialog role, and footer links.

## Findings and fixes

- At 400%, the notification popover exceeded the viewport height and its heading and top actions were hidden above the browser content area. Its maximum height now uses the smaller of 500px and the viewport height minus 32px. The heading and actions are visible, and the footer action is reachable by scrolling inside the popover. It was rechecked at 200%.
- At 400%, the navigation drawer had a horizontal scrollbar. Its width now adapts to the viewport, its labels can wrap, and horizontal overflow is suppressed. The scrollbar is gone; “Contact Inbox” and “Admin” remain readable after vertical scrolling. It was rechecked at 200%.

The production frontend build and containerized `npm run typecheck` passed. The forced 500 was created by temporarily renaming the blog-post table in the disposable database; the original table name was restored and verified immediately after the zoom check. Both Compose projects were stopped without deleting bind data.

NVDA was not included in the completed pass: its portable build stopped at a first-run usage-data privacy prompt. Narrator was the real screen reader used here. The first-run wizard was inspected at its initial database step; the earlier [responsive and keyboard pass](responsive-keyboard-audit.md) covered the full wizard clickthrough.

A later [320 CSS pixel reflow audit](reflow-320-audit.md) checked the narrower viewport that the 400% pass did not reach.
