# Use one payment hierarchy per expense

An expense can reference one payment method and one optional sub-method of that method. This supports breakdowns at either level while keeping the payment represented once in the ledger. A separate funding-source field would support additional breakdowns but would require users to distinguish the payment channel from the source when recording an expense.

Payment methods and sub-methods can be added, renamed, and archived. Archiving removes an option from new entries and preserves it in historical reports. A method total includes expenses recorded directly under that method and expenses assigned to any of its sub-methods.
