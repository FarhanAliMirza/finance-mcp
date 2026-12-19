import { verifyToken } from '@clerk/backend';
import { randomUUID } from 'node:crypto';
import { ensureAccount, transaction } from './database.js';

const userPattern = /^user_[a-zA-Z0-9]+$/;

export function clerkIssuer(publishableKey) {
  const encoded = /^pk_(?:test|live)_([\w+/=-]+)$/.exec(publishableKey)?.[1];
  const domain = encoded && Buffer.from(encoded, 'base64').toString();
  if (!/^[a-z0-9.-]+\$$/i.test(domain)) throw new Error('Invalid CLERK_PUBLISHABLE_KEY.');
  return 'https://' + domain.slice(0, -1);
}

export async function linkAccount(pool, issuer, userId, existingId) {
  if (!userPattern.test(userId)) throw new Error('Supply a Clerk user ID.');
  return transaction(pool, async client => {
    const id = existingId ?? randomUUID();
    if (!existingId) await ensureAccount(client, id);
    await client.query('INSERT INTO finance.dashboard_users (issuer, user_id, account_id) VALUES ($1, $2, $3)',
      [issuer, userId, id]);
    return id;
  });
}

export function isPrivateLanOrigin(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== 'http:' || url.origin !== value) return false;
  const parts = url.hostname.split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [first, second] = parts;
  return first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31);
}

export function originAllowed(candidate, origin, lanAccess = false) {
  return candidate === origin || (lanAccess && isPrivateLanOrigin(candidate));
}

export function installAuth(app, pool, origin, issuer, jwtKey, lanAccess = false) {
  if (!origin.startsWith('https:') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) {
    throw new Error('APP_ORIGIN requires HTTPS outside localhost.');
  }
  app.use(['/api/keys', '/api/ledger'], async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!issuer) return res.status(503).json({ message: 'Sign-in is unavailable.' });
    if (!['GET', 'HEAD'].includes(req.method) && !originAllowed(req.get('Origin'), origin, lanAccess)) return res.sendStatus(403);
    const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(req.get('Authorization'))?.[1];
    const claims = token && await verifyToken(token, { jwtKey }).catch(() => null);
    // Clerk also accepts template tokens. Only a session token can open the dashboard.
    const category = claims && JSON.parse(Buffer.from(token.split('.')[0], 'base64url')).cat;
    if (category !== 'cl_B7d4PD111AAA' || claims.iss !== issuer || !originAllowed(claims.azp, origin, lanAccess) || !claims.sid ||
        !userPattern.test(claims.sub) || claims.sts === 'pending' || !Number.isFinite(claims.exp)) {
      return res.status(401).json({ message: 'Reload the page to sign in again.' });
    }
    const { rows } = await pool.query(
      'SELECT account_id FROM finance.dashboard_users WHERE issuer = $1 AND user_id = $2', [issuer, claims.sub]);
    if (!rows.length) return res.status(403).json({ message: 'Ask the operator to link your login to a ledger.' });
    res.locals.accountId = rows[0].account_id;
    next();
  });
}
