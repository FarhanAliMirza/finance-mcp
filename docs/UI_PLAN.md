# Web UI plan for finance-mcp

An invited ledger owner should be able to record a purchase, check spending against a monthly budget and correct an entry entirely in the browser. An agent connected later should see the same ledger immediately.

## Starting point and scope

Build on the hosted Railway service. The current [website](../src/hosted/web/index.html) handles local password sign-in and agent keys. [Express](../src/hosted/app.js) serves those assets, configuration, health checks, `/api/keys` and remote MCP. Ledger operations are available through [finance tools](../src/finance-tools.js). The browser ledger endpoints below are proposed additions.

Follow [ADR 0005](adr/0005-host-one-ledger-per-account-on-railway.md) and [ADR 0006](adr/0006-manage-agent-api-keys-on-the-website.md). Each owner has one hosted PostgreSQL ledger. The local SQLite ledger and stdio launch path stay separate. The first release excludes import, sync, shared accounts and browser chat. Agents continue to interpret natural language. The website uses structured forms.

## Who uses it and how

The [ledger owner](../GLOSSARY.md) is the only interactive role. Owners can use the site alone or alongside agents. Connected agents act on the owner's behalf and have the same ledger access as one another.

1. First visit. Follow the invitation. Enter the email code to open Overview. An empty ledger offers Add expense and Set monthly budget. Both work before connecting an agent.
2. Record a purchase. Choose Add expense on any signed-in screen. Enter ₹150.25 for coffee. Choose Food and accept today's date. Select UPI, then Google Pay if available. Save the expense. Show the amount and a link to the entry even if its date falls outside the current filters.
3. Review and correct. Select a category or payment method. Open the purchase in the filtered list. Edit it or confirm deletion. Return to the same filters with updated rows and totals. Owners can also correct purchases that an agent recorded.
4. Plan the month. Check how much remains. Review a previous month. Return to the current month to change the limit. Select the spending total to see the expenses.
5. Connect an agent. Create a named key in Agent access. Copy the server URL and secret into the host's secure settings. Ask T3 Code for this month's spending to check the connection. Replace or revoke that connection independently.

## Screens and navigation

Use Overview, Expenses and Budget as primary destinations. Put Payment methods, Agent access and Sign out in the account menu. Keep Add expense visible on mobile. Use same-document navigation with an allowlisted `?view=` parameter so reload and Back work with the existing static root. Reserve the hash for invitation links. Keep search text, drafts and financial details out of URLs.

| Screen | Content and actions |
| --- | --- |
| Sign in | Check the session. Ask for the invited email address and code. Explain any setup issues and offer a retry. Show no ledger content until authenticated. |
| Overview | Lead with month-to-date spending, count and remaining or over-budget amount. Show the actual dates, five recent expenses and ranked category and payment totals. Each breakdown opens filtered Expenses. Show sub-methods nested within their parent to avoid double counting. |
| Expenses | Default to this month. Show the filtered total and count above date-descending rows with description, category, payment path and INR amount. Offer date range, category, description substring and payment filters, Clear filters and Load more. Distinguish an empty ledger from no matches. |
| Expense detail and form | Open a row by ID. Reuse the amount, description, category, expense date and payment controls for create and edit. Show the date, description and amount again in a separate delete confirmation with Cancel focused. |
| Budget | Let the owner choose a month. Show the limit and when it took effect. Show spending and how much remains or exceeds the limit. Show "No budget set" for a null limit. A zero limit is valid. Show amounts without a percentage for zero. Allow changes only for the current month. Explain that the new limit carries forward. Earlier months keep their limits. |
| Payment methods | Group active methods and their children, with archived options separately accessible. Add a method or child, rename in place or confirm archive. Explain that archiving a parent hides its children from new entries and preserves historical links. Show duplicate-name errors beside the field. |
| Agent access | Retain the existing endpoint copy control, active count, key labels, prefixes, expiry and create, replace and revoke actions. Explain the three-active-key limit and 90-day lifetime. Confirm immediate invalidation of the old key. Replacement works even at the limit. |

Use a table on wide screens and stacked expense rows on narrow screens. Keep amounts aligned and breakdown values readable without color. Preserve visible focus, labeled inputs, keyboard navigation, live save/error announcements and focus return from dialogs. Show loading, failure with Retry and genuine zero values distinctly.

## Stack and request path

Extend `src/hosted/web/` with browser ES modules for session, requests, formatting and individual screens. Reuse the current CSS palette, typography, native dialogs and semantic HTML. Use Fetch and Intl, with CSS bars alongside text for breakdowns. This keeps the current static delivery, Helmet policy and single Railway deployment. Continue with Node.js 24+, ESM, Express 5, Zod, pg and Node's test runner. No frontend build step is needed initially.

Add same-origin JSON routes under `/api/ledger`. Use POST for filtered queries so descriptions stay out of access logs. The table lists paths relative to that prefix.

| Proposed request | Existing operation to share |
| --- | --- |
| GET `/context` | `ledger_context` |
| POST `/expenses/query`, POST `/expenses/summary` | `list_expenses`, `summarize_expenses` |
| POST `/expenses`, GET `/expenses/:id` | `add_expense`, `get_expense` |
| PATCH `/expenses/:id`, POST `/expenses/:id/delete` | `edit_expense` with changes, `delete_expense` with explicit `confirmed: true` |
| GET `/budget?month=YYYY-MM`, PUT `/budget` | `get_monthly_budget`, `set_monthly_budget` |
| GET `/payment-options?includeArchived=true`, POST `/payment-options` | `list_payment_options`, `add_payment_option` |
| PATCH `/payment-options/:id`, POST `/payment-options/:id/archive` | `rename_payment_option`, `archive_payment_option` |

Extract shared Zod inputs and operation handlers from the MCP registration layer. Both transports should invoke the same [LedgerStore](../src/ledger.js) behavior, including defaults and validation. Map path IDs and parsed query values explicitly. Return the structured result directly as JSON. Keep MCP envelopes and annotations in the MCP adapter. Keep key actions on the existing `/api/keys` routes.

### Data and interaction rules

- Read currency, categories, timezone and today from context. Use calendar strings throughout. Hosted dates use Asia/Kolkata. Offer today, Monday through today, month to date, last N days including today and inclusive custom dates. Refresh context on resume and date rollover.
- Parse rupees as decimal digits. Convert ₹150.25 to 15025 paise. Require a safe integer result. Reject more than two decimal places. Expenses must be positive. Format INR with Indian grouping. Use server totals throughout.
- Require an active method or a choice of "Skip payment method". Send null if the owner skips. Offer only sub-methods of the selected method. Clear the optional sub-method when the method changes. Preserve archived references on unrelated edits. Omit the method filter to search all payments. Use null for unspecified payments. A method filter includes its sub-methods. A sub-method filter matches only that option.
- Send identical filters to list and summary. Follow `nextOffset` until null, starting with 25 rows. Reset pagination on filter changes or writes. Discard late responses from older filters. Refresh on tab return and after saves so agent changes become visible.
- Generate one `requestKey` per new purchase. Disable duplicate submits. After a timeout, retry the unchanged payload with the same key. On replay, fetch the current entry because the original receipt may predate edits. Explain `expense_deleted` or a key conflict and offer review before another purchase. If the page reloads before confirmation, check history before trying again.
- Send only edited fields. Recheck the entry before destructive confirmation and ask for review if it changed. The current store has no version check, so concurrent edits to the same field can still overwrite each other. Refresh after ambiguous mutations before offering another attempt.

## Authentication and account isolation

1. Use the local invitation and password flow and the HttpOnly session cookie as in [dashboard.js](../src/hosted/web/dashboard.js). Keep agent bearer keys exclusive to remote MCP. Never mint an agent key for the site.
2. Look up the session digest and expiry in PostgreSQL and derive the account from that record. Reject foreign origins on writes and POST queries, require JSON bodies, retain size limits and send `Cache-Control: no-store`. Keep `FINANCE_ENABLE_KEY_MANAGEMENT` scoped to keys. Verify invitation settings before enabling ledger access.
3. Today [ensureAccount](../src/hosted/database.js) runs on invitation and key creation. Reuse its locked, idempotent initialization on first authenticated ledger access so Cash, Credit, UPI and Bank Transfer exist for browser-only owners. Preserve existing data and renamed options.
4. Verify browser sessions and agent keys separately. Run both types of request through the same transaction helper. Preserve the per-account lock, transaction-local runtime role, account setting and [row-level security](../src/hosted/schema.sql). Keep the agent key recheck inside the lock for every MCP operation. Never bypass it through an optional missing credential.
5. Return safe error codes and messages. Map validation to 400, missing sessions to 401, denied origins to 403, missing records to 404, conflicts to 409 and unavailable service to 503. Handle non-JSON failures. On session loss or account change, cancel requests, discard stale results and clear private state before rendering another account. Require sign-in again after expiry without silently resubmitting writes.
6. Render user text as text. Keep tokens, expense data and revealed keys out of persistent app storage and logs. Clear the one-time secret on dismissal, navigation or sign-out. If a secret is lost, offer replacement.

## Build order and milestones

| Phase | Deliverable | Exit check |
| --- | --- | --- |
| 1. Session and read path | Extract shared operations, add authenticated account initialization, context and read routes, and move the key dashboard behind Agent access. | A new owner with zero keys sees seeded methods once. Two accounts cannot read one another's records. Existing stdio, hosted MCP and key tests pass. |
| 2. Review spending | Ship Overview, filtered Expenses, detail and read-only Budget. | A fixture spanning month boundaries and multiple pages produces the same totals and IDs via browser and MCP. Archived and unspecified payments remain searchable. |
| 3. Record and correct | Add create, edit and confirmed delete, including timeout recovery and refresh. | Retrying after a lost response creates no duplicate. Saving two identical purchases with separate keys creates two entries. Canceling deletion keeps the entry. Agent and browser changes appear on either side after refresh. Cross-account writes fail. |
| 4. Manage the ledger | Add budget changes and payment management. | Verify unset, zero and exceeded budgets, carry-forward, unchanged prior months, parent archive and historical labels after rename. |
| 5. Pilot and release | Exercise mobile and desktop flows, keyboard access, session expiry, sign-out, account switching and key rotation. Document setup and recovery in the README. | Run `npm test` with disposable `TEST_DATABASE_URL` for hosted coverage. Verify invitation activation and T3 Code on staging. Complete the [restore drill](adr/0007-recover-from-daily-railway-backups.md) and verify restored keys fail before onboarding owners. |
