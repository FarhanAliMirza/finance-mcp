# Host one ledger per account on Railway

Run the production finance MCP server on Railway so agents on different machines can reach it. Production supports multiple accounts. Each account has its own ledger, and every agent connected to that account has the same tool access.

Use PostgreSQL for the hosted accounts and ledgers. The local SQLite ledger stays separate at launch. The first remote client to verify is T3 Code.
