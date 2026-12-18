import { database } from './database.js';
import { clerkIssuer, linkAccount } from './auth.js';

const [userId, accountId, extra] = process.argv.slice(2);
if (!process.env.DATABASE_URL || !userId || extra !== undefined || accountId === '') {
  throw new Error('Set DATABASE_URL and CLERK_PUBLISHABLE_KEY. Supply user_id [existing_account_id].');
}
const issuer = clerkIssuer(process.env.CLERK_PUBLISHABLE_KEY);
const pool = database(process.env.DATABASE_URL);
try {
  console.log('Linked account', await linkAccount(pool, issuer, userId, accountId));
} finally {
  await pool.end();
}
