# Personal expense tracking

Personal expense tracking records spending and shows how it compares with a monthly budget.

## Language

**Account**

A **Ledger owner's** identity in the hosted service. Agents using the same **Account** use the same **Ledger**.

**API key**

A revocable credential an agent connection uses to access an **Account** and its **Ledger**. A key expires 90 days after creation, and an **Account** can have up to three active keys.

**Expense**

A recorded outflow of money in INR with an amount, a category, a description, and an **Expense date**. An **Expense** can have one **Payment method** and an optional **Payment sub-method** under it.

**Expense date**

The local calendar date on which an **Expense** occurred. It determines which spending periods include the expense.

**Ledger**

A person's collection of recorded **Expenses**.

**Ledger owner**

The person whose **Expenses** and **Monthly budget** the **Ledger** records. Agents use the ledger on the owner's behalf.

**Monthly budget**

A spending limit against which a person's **Expenses** for a calendar month are measured. The limit carries forward until a new limit takes effect.

**Payment method**

The way an **Expense** was paid. The starting methods are Cash, Credit, UPI, and Bank Transfer. It can be unspecified.

**Payment sub-method**

A named option within a **Payment method**, such as Google Pay within UPI or NEFT within Bank Transfer.

**Spending pace**

How much the **Ledger owner** has spent so far this month compared with the share of the **Monthly budget** that would cover the same days at an even daily rate.

**Tag**

An optional label that groups **Expenses** across categories for review. A single **Expense** can have several tags, such as Delhi and Birthday.

**Automatic tagging rule**

A time-limited instruction from the **Ledger owner** to apply a **Tag** to **Expenses** recorded through an agent. The **Expense date** determines whether the rule applies, and the owner can restrict it to certain categories.
