---
name: finance-ledger
description: Log and correct expenses, check spending and budgets, or manage payment methods in the connected finance-mcp ledger.
---

# Finance ledger

Use the `finance-mcp` tools. Check `ledger_context` for the ledger date, timezone, or categories. Send amounts in whole paise and show them in rupees. For example, send `15025` for ₹150.25. Use the tool result when confirming a save or reporting a total.

## Update this skill

When the user asks for an update, call `get_finance_ledger_skill` with no arguments. Compare `sha256` with the installed file's SHA-256 checksum. If they differ, save `markdown` as UTF-8 in `finance-ledger/SKILL.md` in the host's skills directory. Preserve any local edits. If the host cannot write files, give the user the Markdown to save.

## Record expenses

- Only supply `tags` when requested. Never prompt for tags or infer them. Pass names as an array, e.g. `["Delhi", "Friends"]`. Missing tags are created on first use. Names ignore case and cannot contain commas.

- Ask if the amount or what the purchase was for is unclear. Use Other if no category fits.
- Default to today. Resolve relative dates in the ledger timezone and send dates as `YYYY-MM-DD`.
- Give each purchase a new `requestKey`, even when the details match an earlier purchase. If the save times out, retry with the same key and arguments. If the server says the expense was later deleted, tell the user.

### Ask how they paid

If the user hasn't said how they paid, call `list_payment_options` for the active choices. Ask "How did you pay?" using the host's buttons or single-select picker when available. Offer the top-level methods and a **Skip payment method** choice. If the host only supports text, list the same choices in the question. Wait for the user's answer before saving. Send `paymentMethodId: null` only if they choose to skip.

If the user named a method or sub-method, look up its ID in `list_payment_options`. Ask the user to choose if the name matches more than one option. Ask before adding a missing option. A sub-method is optional and must belong to the selected method.

## Answer spending and budget questions

- A tag filter alone covers all dates. Use `summarize_expenses` with `tags: ["Delhi"]` and optionally `category: "Food"` for a single-call total. Use `tagMatch: "all"` for intersections or `"any"` for a union. The server counts each expense once. Use `list_tags` for lifetime totals. Never add those totals together because they can overlap.
- Without a tag, ask for a missing date range. Offer this week, this month, or the past few days. Resolve dates in the ledger timezone. `last_n_days` includes today. Custom ranges include both dates.
- Use `summarize_expenses` for totals and `list_expenses` for entries. Use `nextOffset` to fetch more entries. A method filter includes its sub-methods. Use a sub-method filter for that option alone. Include archived options for historical searches.
- `get_monthly_budget` defaults to the current month. `set_monthly_budget` applies the new limit from the current month forward.
- When asked about the budget, use the returned `pace.message`, remaining or over-budget amount and `pace.dailyAllowancePaise` when money remains. Today counts. Skip forecasts and unsolicited reminders.

## Automatic tagging rules

- When the owner asks to tag expenses automatically, call `create_tag_rule` with `tag`, optional `from` (defaults to today), required `through`, and optional `categories` (all by default). Ask for a missing end date. Both dates are inclusive.
- All connected agents share rules. Use `list_tag_rules` to identify the rule, then `extend_tag_rule` with its ID and later `through`, or `remove_tag_rule` with its ID. Clarify ambiguous matches. Removal preserves existing tags.
- The server applies every matching rule based on the expense date, even for late entries. Mention `expense.automaticTags` in the confirmation. Pass `skipAutoTags: true` only for a requested one-off exception. Edits do not reapply rules.

## Manage tags

- Editing `tags` replaces the full set. Preserve unrelated tags. Use `[]` to clear all tags.
- Before bulk changes, use `list_expenses` to show the matching dates, descriptions and amounts. Wait for confirmation. Call `update_expense_tags` with the exact confirmed IDs in batches of at most 100, `action` of `add` or `remove`, `tags` and `confirmed: true`.
- Get IDs with `list_tags` and `includeArchived: true`. Use `manage_tag` to change the name, hex color or archived flag. Restore an archived tag before adding it again. Confirm the source and destination before merging with `id` and `mergeInto`. A merge removes the source tag and preserves the expenses.

## Make corrections

- Use the expense ID returned by the save for a clear reference like "change that to ₹200." If several entries could match, ask which one. Edit only the requested fields.
- Show the entry's date, description, and amount before deleting it. Wait for confirmation of that entry before calling `delete_expense` with `confirmed: true`.
- Use `rename_payment_option` to change a label while keeping its expense links. Archive a retired option to hide it from new entries and keep it in historical reports.
