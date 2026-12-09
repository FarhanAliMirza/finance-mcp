---
name: finance-ledger
description: Use the local finance-mcp ledger to record or correct personal expenses, answer spending questions, check or set a monthly budget, and manage payment methods.
---

# Finance ledger

Use the `finance-mcp` tools. `ledger_context` gives the local date, timezone, currency, and categories when needed. Amount fields are whole INR paise. Convert ₹150.25 to `15025` and display it in rupees. Report saved entries and totals from tool results.

## Record expenses

- Extract the amount and a short description. Ask if either is unclear. Select the best supported category, using Other when none fits.
- Use the ledger's current date if the user omitted the date. Resolve relative dates in the ledger timezone and send explicit dates as `YYYY-MM-DD`.
- Before saving, ask how the user paid if they haven't said. Offer the available methods from `list_payment_options`. Save with `paymentMethodId: null` only if the user explicitly chooses to skip the payment method.
- When the user specifies a payment, look up its ID and optional sub-method ID with `list_payment_options`. Clarify an ambiguous choice. Ask before adding a missing option, and use one method with at most one of its sub-methods.
- Use a fresh `requestKey` for each intended expense. After an uncertain save, retry with the same key and arguments. A separate purchase gets a new key even if its details match. If the server says the previous expense was deleted, report that result before considering a new save.

## Answer spending and budget questions

- For expense lists and spending summaries, ask for a range when the user gives none. Offer this week, this month, or the past few days. Use the ledger's timezone when resolving dates. `last_n_days` includes today, and custom dates are inclusive.
- Use `summarize_expenses` for totals and `list_expenses` for individual records. Follow `nextOffset` if more results are needed. A method filter includes its sub-methods. Pick a sub-method filter for a question about just that option. Include archived options when identifying historical payments.
- Use `get_monthly_budget` for budget questions. Its default is the current month. Use `set_monthly_budget` when the user asks to set a new limit. It applies from the current month forward.

## Make corrections

- Use the previously returned expense ID for an unambiguous reference such as “change that to ₹200.” Otherwise use the available context to find candidate records and ask which one to change. Keep the original fields the user did not ask to change.
- Before calling `delete_expense`, show the exact entry with its date, description, and amount, then get confirmation. Set `confirmed` only after the user confirms that entry.
- For payment names, use `rename_payment_option` to keep existing expense links. Archive an option when the user wants to retire it from new entries. Its historical expenses remain in the ledger.
