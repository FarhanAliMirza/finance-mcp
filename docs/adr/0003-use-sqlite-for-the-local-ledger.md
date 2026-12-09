# Use SQLite for the local ledger

V1 starts with an empty ledger in a local SQLite file. The MCP server runs on the same machine as the agent, so SQLite keeps setup to a file path and avoids running a dedicated database process. Existing Telegram history stays in the bot's PostgreSQL ledger.
