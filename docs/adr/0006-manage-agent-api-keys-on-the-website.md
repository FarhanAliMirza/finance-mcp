# Manage agent API keys on the website

Clerk handles dashboard sign-in. An operator links a Clerk issuer and user ID to one ledger. Each account can hold up to three active API keys. A key expires 90 days after creation and can be revoked independently. Expired and revoked keys free a slot.

The server verifies Clerk sessions only on dashboard routes. PostgreSQL stores a SHA-256 digest of each random 32-byte agent key. Account owners can replace a key in one operation that issues its successor and revokes the old key while preserving the three-key limit.

Each key grants access to the issuing account's ledger. The MCP host supplies the key with its connection, and the server resolves the account from that credential.
