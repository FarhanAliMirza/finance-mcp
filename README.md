<img src="src/hosted/web/icon.svg" width="64" height="64" alt="Finance MCP">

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
- “Record ₹450 for lunch via UPI and tag it Delhi and Friends.”
- “How much did I spend on food tagged Delhi?”
- “How am I doing against this month's budget?”

Enter optional tags separated by commas on the website. Open Expenses to filter by any or all tags, select purchases for a bulk change, or manage tags. Choose All dates for a lifetime tag report. Overview shows up to five recently used tags from this month and last month with their lifetime totals.

Open Rules or ask an agent to create, extend or remove a rule. Try ?Tag food and travel expenses Delhi from December 10 through December 15.? All agents on the ledger apply matching rules by expense date, including late entries. Ask to skip automatic tags for one expense when needed. Website entries stay manual. Removing a rule leaves existing tags intact.

With a current budget, Overview and Budget show your spending pace and the daily amount available including today. The server compares the percentage spent with the percentage of the month elapsed. See the [calculation and thresholds](docs/tags-and-spending-pace.md#pace-calculation).

Run `npm test` to exercise the stdio tools against a temporary ledger.

## Railway deployment

Deploy the repository root as the web service and attach a private PostgreSQL service. Set `DATABASE_URL` to the PostgreSQL service's private Railway reference, set `PORT=8080`, and set `APP_ORIGIN` to the HTTPS web origin. Use `/healthz` as the service health check. The hosted app initializes its PostgreSQL schema at startup. Keep the database off the public network.

### Hosted sign-in and agent access

Clerk handles dashboard sign-in, recovery and sign-out. The server checks [Clerk session tokens](https://clerk.com/docs/reference/backend/verify-token) locally. PostgreSQL holds the account links and agent key digests. The MCP endpoint works without Clerk.

1. Choose the Clerk access mode for the app. Use Invite-only to require invitations for new users. Use the same Clerk instance for both keys below.
2. Set `CLERK_PUBLISHABLE_KEY` to the publishable key. Set `CLERK_JWT_KEY` to the PEM public key from the Clerk dashboard. The service accepts literal newlines or `\n`. It needs no Clerk secret key.
3. Set `FINANCE_ENABLE_KEY_MANAGEMENT=true` to allow owners to manage agent keys. Linked owners can use the ledger even when this flag is off. Start the service with `node src/hosted/start.js`. Use the exact `APP_ORIGIN`, including the port. Local tests can use HTTP on localhost or 127.0.0.1.
4. Set `FINANCE_AUTO_PROVISION=true` to give each new dashboard user an empty ledger on their first verified sign-in. This applies to anyone who can sign in through the configured Clerk instance. An existing account link takes precedence. For an owner who needs an existing ledger, verify their identity and link their Clerk user ID before their first sign-in.

```sh
# Create a ledger for a new owner.
node src/hosted/link-account.js user_Example123
# Keep an existing ledger and its active keys.
node src/hosted/link-account.js user_Example123 existing-account-id
```

For migration, use the exact ID from `finance.accounts`. Omitting it creates a separate ledger. If automatic provisioning is disabled, an operator must link each account once. The server never matches accounts by email. It ignores old password and session tables. The migration leaves those tables intact.

#### Use the dashboard

Open `APP_ORIGIN` and sign in with the linked Clerk account. Overview shows monthly spending and the remaining budget. Select a category or payment method to see its expenses. Choose Add expense to record a purchase. Open an expense to edit or delete it.

Use Budget to review past months or change the current limit. Open the account menu for Payment methods. The dashboard and connected agents share the hosted ledger. The local SQLite ledger stays separate.

Open Agent to copy the MCP server URL and manage API keys. Copy the JSON template if your host supports `mcpServers`. Replace `YOUR_API_KEY` in your host's secret settings. Use Copy Markdown or download the skill. Save it as `finance-ledger/SKILL.md` in your agent's skills directory.

#### Dashboard sessions

The dashboard sends a Clerk session token with each request to `/api/ledger` and `/api/keys`. The server checks the signature, expiry, issuer and app origin. It looks up the issuer and user ID in `finance.dashboard_users`. POST, PATCH and PUT require a matching Origin header. The ledger routes share validation and operations with MCP. Only agent connections need an API key.

When Clerk rotates its signing key, update `CLERK_JWT_KEY` and restart the web service. A signed token can remain valid until it expires. To block dashboard access at once, set `revoked_at` to `now()` on the owner's row in `finance.dashboard_users`. Keep the row so the sign-in cannot create another ledger. Revoke agent keys separately.

#### Update the agent skill

Call `get_finance_ledger_skill` with no arguments. The tool returns the full Markdown as text. Its structured result includes `filename`, `markdown` and `sha256`. An agent with file access can compare the checksum and save the updated file in its skills directory.

Hosted clients get the version on the running deployment. Local clients get the version in their checkout. Both read the file on each call. For a direct download, use `GET /skills/finance-ledger/SKILL.md` on the hosted server.

#### Connect an agent

Create a key and copy it immediately to the MCP host's secret settings. Configure the hosted `/mcp` URL with `Authorization: Bearer <key>` on every request. Each account can have three active keys. Each key expires after 90 days. Replace or revoke keys in the dashboard. Signing out leaves agent connections active. Local stdio needs no credentials.

Set `TEST_DATABASE_URL` to a disposable PostgreSQL database with permission to create roles, then run `npm test` to exercise the hosted protocol and account isolation. The hosted tests create synthetic rows in that database.

### Daily backups and restore

Deploy `ops/backup` as a separate Railway service, with that directory as the upload root. Set its cron schedule to `30 20 * * *` in UTC, and its restart policy to Never. Give it the PostgreSQL service's private `DATABASE_URL` and these private bucket references:

| Service variable | Bucket variable |
| --- | --- |
| `BACKUP_BUCKET` | `BUCKET` |
| `AWS_ENDPOINT_URL` | `ENDPOINT` |
| `AWS_DEFAULT_REGION` | `REGION` |
| `AWS_ACCESS_KEY_ID` | `ACCESS_KEY_ID` |
| `AWS_SECRET_ACCESS_KEY` | `SECRET_ACCESS_KEY` |

Each run checks the archive before upload and verifies the stored size. Archives are timestamped under `finance/`. The job keeps existing exports. Monitor the latest successful run and archive date.

To test a restore, download an archive and run `sh ops/backup/restore.sh <archive>` with `RESTORE_DATABASE_URL` pointing to a fresh, private PostgreSQL database. The script revokes restored API keys. Check restored account links against current Clerk users and access decisions before reopening the dashboard. Start the app on the restored database to reapply its ledger grants, verify ledger contents in isolation, and issue fresh keys before allowing agents to connect.
