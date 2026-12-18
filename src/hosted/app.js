import express from 'express';
import helmet from 'helmet';
import { clerkIssuer, installAuth } from './auth.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { createFinanceServer } from '../finance-tools.js';
import { LedgerError } from '../ledger.js';
import { authenticateKey, changeKey, HostedLedger, listKeys } from './database.js';

const assets = fileURLToPath(new URL('web/', import.meta.url));
const keyAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), label: z.string().trim().min(1).max(80) }),
  z.strictObject({ action: z.literal('replace'), id: z.uuid() }),
  z.strictObject({ action: z.literal('revoke'), id: z.uuid() }),
]);

export function createHostedApp({ pool, origin, publishableKey, jwtKey, keyManagementEnabled = false }) {
  origin = new URL(origin).origin;
  const issuer = keyManagementEnabled && publishableKey && jwtKey ? clerkIssuer(publishableKey) : null;
  const clerk = issuer ? [issuer, 'https://challenges.cloudflare.com'] : [];
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  const json = express.json({ limit: '24kb' });
  app.use(helmet({ contentSecurityPolicy: { directives: {
    scriptSrc: ["'self'", ...clerk],
    connectSrc: ["'self'", ...clerk, ...(issuer ? ['https://*.protect.clerk.com', 'https://clerk-telemetry.com'] : [])],
    imgSrc: ["'self'", 'data:', ...(issuer ? [issuer, 'https://img.clerk.com'] : [])],
    frameSrc: issuer ? clerk : ["'none'"], frameAncestors: ["'none'"],
    workerSrc: ["'self'", 'blob:'],
    upgradeInsecureRequests: null,
  } } }));

  app.get('/healthz', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', keyManagementEnabled: Boolean(issuer) });
  });
  app.get('/app-config.js', (_req, res) => {
    res.set('Cache-Control', 'no-store').type('js').send(`window.financeConfig = ${JSON.stringify({
      clerk: issuer ? { issuer, publishableKey } : null,
      endpoint: `${origin}/mcp`,
    })};`);
  });

  installAuth(app, pool, origin, issuer, jwtKey);
  app.get('/api/keys', async (_req, res) => {
    return res.json(await listKeys(pool, res.locals.accountId));
  });
  app.post('/api/keys', json, async (req, res) => {
    const action = keyAction.safeParse(req.body);
    if (!action.success) return res.status(400).json({ message: 'Enter a key name between 1 and 80 characters or choose an existing key.' });
    return res.json(await changeKey(pool, res.locals.accountId, action.data));
  });

  app.all('/mcp', async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const callerOrigin = req.get('Origin');
    if (callerOrigin && callerOrigin !== origin) return res.sendStatus(403);
    const authorization = req.get('Authorization');
    const accountId = await authenticateKey(pool, authorization);
    if (!accountId) {
      return res.set('WWW-Authenticate', 'Bearer realm="finance-mcp"').status(401)
        .json({ error: 'An active Finance MCP API key is required.' });
    }
    if (req.method !== 'POST') return res.set('Allow', 'POST').sendStatus(405);
    res.locals.ledger = new HostedLedger(pool, accountId, authorization);
    return next();
  });
  app.post('/mcp', json, async (req, res) => {
    const ledger = res.locals.ledger;
    const server = createFinanceServer(ledger, run => ledger.execute(run));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.once('close', () => { void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  app.use(express.static(assets, { extensions: false, index: 'index.html' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof LedgerError) {
      return res.status(error.code === 'key_not_found' ? 404 : 409).json({ message: error.message });
    }
    if (error.status === 400 || error.status === 413) return res.sendStatus(error.status);
    console.error('finance-mcp request failed', req.method, error.code ?? error.name);
    return res.status(503).json({ message: 'The service could not complete this request.' });
  });
  return app;
}
