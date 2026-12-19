# Tags and spending pace

These design decisions apply to the website and both local and hosted MCP servers.

## Tags

An expense keeps its category and can have any number of tags, including none. The agent adds tags on request and skips the tag question when recording an expense. The website supports manual tagging without a separate Tags page.

Create a tag on first use. Treat "Delhi", "delhi" and "DELHI" as the same tag within a ledger. Before adding or removing tags in bulk, show the matching expenses and ask for confirmation. Removing tags preserves the expenses.

The server returns the total and category breakdown in one call. The owner can also filter by category, such as food in Delhi. [Tagged reports cover all dates by default](adr/0008-allow-tag-reports-without-dates.md).

The owner can search for expenses with any selected tag or with all selected tags. Count each matching expense once, even if several tags match.

Renaming a tag preserves its expense links. Merging combines the links under one tag. Archiving hides the tag when recording new expenses and keeps it available in reports.

The owner can restore archived tags with their history intact. Assign each tag a consistent colour automatically and let the owner change it. The expense form offers no suggestions while the owner types.

Show up to five distinct recently used tags on the dashboard. Start with the current calendar month and fill any remaining slots with tags from the previous calendar month. Show lifetime spending beside each tag, including expenses outside those two months. Skip older months when selecting tags. Agents can retrieve a list of tags and spending totals in one call.

## Automatic tagging

The owner chose a dedicated Rules page (A) for reviewing rules and agent conversation (C) for managing them while recording expenses. Both use the same ledger rules. The prototype is preserved on `prototype/tagging-rules` at `f97bb12`. Keep rules off the dashboard and apply them only to expenses recorded through agents.

Each rule requires an end date. Ask for it if the owner leaves it out. The owner can extend or cancel a rule and skip automatic tagging for an individual expense.

Match the expense date and any category condition. Apply all matching rules. A rule covering December 10 through 15 still applies when an agent records a December 12 dinner on December 17.

All agents connected to the same ledger share its rules. Agents mention automatically applied tags when confirming an expense. Editing an expense date or category preserves its tags. Cancelling a rule also preserves tags already applied.

## Spending pace

When the owner has a monthly budget, compare spending so far with an even daily share of the budget over the calendar month. Show how much remains and the average available per day. The server calculates these figures.

Show the suggestion on the dashboard and when the owner asks about the budget. Skip scheduled notifications and reminders after purchases.

Include today in the days left when calculating the daily allowance. Limit suggestions to the current month and omit month-end forecasts. Show final totals for past months. With no budget, skip the suggestion. With a zero budget, any spending exceeds the limit.

### Pace calculation

Round the percentage of the budget spent and the percentage of the month elapsed separately to whole numbers. Subtract the second from the first to get the gap in percentage points. Count today as an elapsed day.

Count all expenses through today, including rent and investments. Use fixed thresholds of 5 percentage points for `ON_TRACK_SLACK_PCT` and 10 for `SLIGHTLY_AHEAD_MAX_PCT`. Use the first matching row.

| Condition | Status |
| --- | --- |
| Spending exceeds the budget, even by one paisa | `over` |
| Gap exceeds `SLIGHTLY_AHEAD_MAX_PCT` | `too_fast` |
| Gap exceeds `ON_TRACK_SLACK_PCT` | `slightly_ahead` |
| Gap falls below negative `ON_TRACK_SLACK_PCT` | `under` |
| Otherwise | `on_track` |

For a zero budget, use 0% usage with no spending and 100% with any spending. Use predefined friendly wording for each status and show the remaining amount or the amount over budget.

On day 15 of a 30-day month with a ₹30,000 budget, ₹16,649 rounds to 55% and stays on track. At ₹16,650, usage rounds to 56% and spending moves slightly ahead. At ₹18,150, usage rounds to 61% and spending moves too fast.
