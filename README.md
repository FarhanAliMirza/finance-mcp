<img src="assets/icon.svg" width="64" height="64" alt="">

# finance-mcp

Local MCP tools and a companion agent skill for tracking personal expenses in INR. The agent interprets requests. The server records expenses in SQLite and calculates spending and budget totals.

## Set up locally

1. Install Node.js 24 or later and run `npm ci` in this directory.
2. In T3 Code, add a project MCP server named `finance-mcp` using stdio. Set its command to `node` (or the absolute path to `node.exe`) and its sole argument to the absolute path to `src/server.js`.
3. Use the repository's `.agents/skills/finance-ledger` skill. For a host that doesn't discover project skills, copy the `finance-ledger` folder to its skills directory.

Optional environment variables for the MCP server:

| Variable | Default | Purpose |
| --- | --- | --- |
| `FINANCE_DB_PATH` | `~/.finance-mcp/ledger.sqlite` | Ledger file. Use an absolute path for a custom location. |
| `FINANCE_TIMEZONE` | `Asia/Kolkata` | Local dates and budget periods. Use an IANA timezone. |

The ledger starts empty. Its initial payment methods are Cash, Credit, UPI, and Bank Transfer. Add sub-methods through the agent as needed. The server launches directly with `node src/server.js` and reserves stdout for MCP messages.

## Try it

- “Log ₹150.25 for coffee via UPI.”
- “How much did I spend this week?”
- “Set my monthly budget to ₹20,000.”
- “Add Google Pay under UPI.”

Run `npm test` to exercise the stdio tools against a temporary ledger.
