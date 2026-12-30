import { database, migrate } from './database.js';
import { createHostedApp } from './app.js';

const { DATABASE_URL, APP_ORIGIN, PORT = '8080' } = process.env;
if (!DATABASE_URL || !APP_ORIGIN) throw new Error('DATABASE_URL and APP_ORIGIN are required.');

const pool = database(DATABASE_URL);
const app = createHostedApp({
  publishableKey: process.env.CLERK_PUBLISHABLE_KEY,
  jwtKey: process.env.CLERK_JWT_KEY?.replaceAll('\\n', '\n'),
  pool, origin: APP_ORIGIN,
  keyManagementEnabled: process.env.FINANCE_ENABLE_KEY_MANAGEMENT === 'true',
  lanAccess: process.env.FINANCE_LAN_ACCESS === 'true',
  autoProvision: process.env.FINANCE_AUTO_PROVISION === 'true',
});
await migrate(pool);
const server = app.listen(Number(PORT), '0.0.0.0', () => console.log(`Finance MCP is listening on port ${PORT}`));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close(() => { void pool.end(); }));
}
