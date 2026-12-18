import { readFile } from 'node:fs/promises';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { INITIAL_METHODS, LedgerError, LedgerStore, nameKey } from '../ledger.js';

export const MAX_KEYS = 3;
const keyPattern = /^fmcp_[A-Za-z0-9_-]{43}$/;
const keyFields = 'id, label, prefix, created_at AS "createdAt", expires_at AS "expiresAt", revoked_at AS "revokedAt"';

export function digest(key) {
  return createHash('sha256').update(key).digest('hex');
}

function exactInteger(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new LedgerError('total_out_of_range', 'The total exceeds the supported range. Narrow the date range.');
  return number;
}

export function database(url) {
  const pool = new pg.Pool({
    connectionString: url, max: 10, connectionTimeoutMillis: 5000, statement_timeout: 8000,
    types: { getTypeParser: (oid, format) => [20, 1700].includes(oid) ? exactInteger : pg.types.getTypeParser(oid, format) },
  });
  pool.on('error', error => console.error('finance-mcp database connection', error.code ?? error.name));
  return pool;
}

export async function transaction(pool, work) {
  const client = await pool.connect();
  let connectionError;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      connectionError = rollbackError;
    }
    throw error;
  } finally {
    client.release(connectionError);
  }
}

export async function migrate(pool) {
  const sql = await readFile(new URL('schema.sql', import.meta.url), 'utf8');
  await transaction(pool, async client => {
    await client.query('SELECT pg_advisory_xact_lock(93216197)');
    await client.query(sql);
  });
}

function lockAccount(client, accountId) {
  return client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [accountId]);
}

async function scopeLedger(client, accountId) {
  await client.query('SET LOCAL search_path = finance, pg_catalog');
  await client.query('SET LOCAL ROLE finance_ledger_runtime');
  await client.query("SELECT set_config('finance.account_id', $1, true)", [accountId]);
}

export async function ensureAccount(client, accountId) {
  await lockAccount(client, accountId);
  const { rowCount } = await client.query('INSERT INTO finance.accounts (id) VALUES ($1) ON CONFLICT DO NOTHING', [accountId]);
  if (rowCount === 0) return;
  await scopeLedger(client, accountId);
  for (const name of INITIAL_METHODS) {
    const id = name.toLowerCase().replaceAll(' ', '-');
    await client.query('INSERT INTO payment_options (id, name, name_key) VALUES ($1, $2, $3)', [id, name, nameKey(name)]);
  }
  await client.query('RESET ROLE');
}

export async function listKeys(pool, accountId) {
  const { rows } = await pool.query(`SELECT ${keyFields} FROM finance.api_keys WHERE account_id = $1
    AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC, id`, [accountId]);
  return { keys: rows, limit: MAX_KEYS };
}

export async function changeKey(pool, accountId, { action, id, label }) {
  if (action === 'create') await transaction(pool, client => ensureAccount(client, accountId));
  return transaction(pool, async client => {
    await lockAccount(client, accountId);
    if (action === 'revoke' || action === 'replace') {
      const { rows } = await client.query(`UPDATE finance.api_keys SET revoked_at = now()
        WHERE account_id = $1 AND id = $2 AND revoked_at IS NULL AND expires_at > now() RETURNING label`, [accountId, id]);
      if (!rows[0]) throw new LedgerError('key_not_found', 'This key is no longer active.');
      if (action === 'revoke') return { revokedId: id };
      label = rows[0].label;
    }

    const { rows: [count] } = await client.query(`SELECT count(*) AS active FROM finance.api_keys
      WHERE account_id = $1 AND revoked_at IS NULL AND expires_at > now()`, [accountId]);
    if (count.active >= MAX_KEYS) throw new LedgerError('key_limit', 'You can have up to three active keys. Replace or revoke a key to continue.');
    const secret = `fmcp_${randomBytes(32).toString('base64url')}`;
    const { rows: [key] } = await client.query(`INSERT INTO finance.api_keys (id, account_id, label, prefix, digest)
      VALUES ($1, $2, $3, $4, $5) RETURNING ${keyFields}`, [randomUUID(), accountId, label, secret.slice(0, 13), digest(secret)]);
    return { key, secret };
  });
}

export async function authenticateKey(db, authorization) {
  const key = /^Bearer (.+)$/i.exec(authorization ?? '')?.[1];
  if (!key || !keyPattern.test(key)) return null;
  const { rows } = await db.query(`SELECT account_id FROM finance.api_keys
    WHERE digest = $1 AND revoked_at IS NULL AND expires_at > now()`, [digest(key)]);
  return rows[0]?.account_id ?? null;
}

function statements(client) {
  return {
    prepare(sql) {
      let parameter = 0;
      const query = sql.replaceAll('instr(', 'strpos(').replaceAll('?', () => `$${++parameter}`);
      return {
        get: async (...values) => (await client.query(query, values)).rows[0],
        all: async (...values) => (await client.query(query, values)).rows,
        run: async (...values) => ({ changes: (await client.query(query, values)).rowCount }),
      };
    },
  };
}

export class DashboardLedger extends LedgerStore {
  constructor(pool, accountId, clock) {
    const connection = new AsyncLocalStorage();
    super({ prepare: sql => statements(connection.getStore()).prepare(sql) }, 'Asia/Kolkata', clock, 'account_id, effective_month');
    this.connection = connection;
    this.pool = pool;
    this.accountId = accountId;
  }

  execute(work, verify) {
    return transaction(this.pool, async client => {
      await lockAccount(client, this.accountId);
      if (verify) await verify(client);
      await scopeLedger(client, this.accountId);
      return this.connection.run(client, work);
    });
  }

  async dailySpending(filters) {
    const { where, values } = await this.expenseQuery(filters);
    return this.db.prepare(`
      SELECT expense_date AS date, sum(amount_paise) AS "totalPaise"
      FROM expenses WHERE ${where} GROUP BY expense_date ORDER BY expense_date
    `).all(...values);
  }

  transaction(work) {
    return work();
  }
}

export class HostedLedger extends DashboardLedger {
  constructor(pool, accountId, authorization, clock) {
    super(pool, accountId, clock);
    this.authorization = authorization;
  }

  execute(work) {
    return super.execute(work, async client => {
      if (await authenticateKey(client, this.authorization) !== this.accountId) {
        throw new LedgerError('invalid_key', 'This API key is no longer active.');
      }
    });
  }
}
