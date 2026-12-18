---
name: finance-ledger
description: Log and correct expenses, check spending and budgets, or manage payment methods in the connected finance-mcp ledger.
---

# Finance ledger

Use the `finance-mcp` tools. Check `ledger_context` for the ledger date, timezone, or categories. Send amounts in whole paise and show them in rupees. For example, send `15025` for ₹150.25. Use the tool result when confirming a save or reporting a total.

## Record expenses

- Ask if the amount or what the purchase was for is unclear. Use Other if no category fits.
- Default to today. Resolve relative dates in the ledger timezone and send dates as `YYYY-MM-DD`.
- Give each purchase a new `requestKey`, even when the details match an earlier purchase. If the save times out, retry with the same key and arguments. If the server says the expense was later deleted, tell the user.

### Ask how they paid

If the user hasn't said how they paid, call `list_payment_options` for the active choices. Ask "How did you pay?" using the host's buttons or single-select picker when available. Offer the top-level methods and a **Skip payment method** choice. If the host only supports text, list the same choices in the question. Wait for the user's answer before saving. Send `paymentMethodId: null` only if they choose to skip.

If the user named a method or sub-method, look up its ID in `list_payment_options`. Ask the user to choose if the name matches more than one option. Ask before adding a missing option. A sub-method is optional and must belong to the selected method.

## Answer spending and budget questions

- Ask for a date range if the user requests expenses or spending totals without one. Offer this week, this month, or the past few days. Resolve dates in the ledger timezone. `last_n_days` includes today. Custom ranges include both dates.
- Use `summarize_expenses` for totals and `list_expenses` for entries. Use `nextOffset` to fetch more entries. A method filter includes its sub-methods. Use a sub-method filter for that option alone. Include archived options for historical searches.
- `get_monthly_budget` defaults to the current month. `set_monthly_budget` applies the new limit from the current month forward.

## Make corrections

- Use the expense ID returned by the save for a clear reference like "change that to ₹200." If several entries could match, ask which one. Edit only the requested fields.
- Show the entry's date, description, and amount before deleting it. Wait for confirmation of that entry before calling `delete_expense` with `confirmed: true`.
- Use `rename_payment_option` to change a label while keeping its expense links. Archive a retired option to hide it from new entries and keep it in historical reports.
