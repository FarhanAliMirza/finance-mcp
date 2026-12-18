import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Ledger } from './ledger.js';
import { createFinanceServer } from './finance-tools.js';

const configuredPath = process.env.FINANCE_DB_PATH;
const dbPath = configuredPath === ':memory:'
  ? configuredPath
  : resolve(configuredPath || join(homedir(), '.finance-mcp', 'ledger.sqlite'));
if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });

const ledger = new Ledger(dbPath, process.env.FINANCE_TIMEZONE || 'Asia/Kolkata');
let pending = Promise.resolve();
const server = createFinanceServer(ledger, run => {
  const operation = pending.then(run);
  pending = operation.catch(() => {});
  return operation;
});

const transport = new StdioServerTransport();
server.onclose = () => { void pending.then(() => ledger.close()); };
await server.connect(transport);
