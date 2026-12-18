import { openLedger } from './ledger-ui.js';
const get = id => document.getElementById(id);
const config = window.financeConfig;
let session;
let busy = false;
let skillMarkdown = '';
let loadingSkill = false;

function announce(message, error = false) {
  get('status').textContent = message;
  get('status').toggleAttribute('data-error', error);
}

async function api(body, path = '/api/keys', method = body ? 'POST' : 'GET') {
  const token = await session.getToken();
  if (!token) return endSession();
  const headers = { Authorization: 'Bearer ' + token };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, {
    method, signal: AbortSignal.timeout(15000), headers, cache: 'no-store', body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 401) return endSession();
  const result = await response.json().catch(() => null);
  if (!result) throw new Error('The server did not return a result. Check the ledger before retrying.');
  if (!response.ok) throw Object.assign(new Error(result.message || 'Please try again.'), {
    status: response.status, code: result.code,
  });
  return result;
}

const icons = {
  copy: 'M9 9h12v12H9zM15 6V3H3v12h3',
  check: 'M4 12l5 5L20 6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  replace: 'M3 11a9 9 0 0 1 16-5l2 3m0-6v6h-6M21 13a9 9 0 0 1-16 5l-2-3m0 6v-6h6',
  revoke: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  close: 'M6 6l12 12M18 6 6 18',
};

function iconAction(element, icon, label = element.textContent) {
  element.title = label;
  element.setAttribute('aria-label', label);
  element.classList.add('icon-action', 'icon-' + icon);
  const glyph = name => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`;
  element.innerHTML = glyph(icon) + (icon === 'copy' ? glyph('check') : '');
}

function button(icon, label, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'quiet';
  iconAction(element, icon, label);
  element.addEventListener('click', action);
  return element;
}

const expiration = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

async function refresh() {
  const { keys, limit } = await api();
  get('key-count').textContent = `${keys.length} of ${limit}`;
  get('empty').hidden = keys.length > 0;
  get('create-button').disabled = keys.length >= limit;
  get('keys').replaceChildren(...keys.map(key => {
    const row = document.createElement('li');
    row.className = 'key';
    const info = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = key.label;
    const details = document.createElement('p');
    details.textContent = `${key.prefix}… · Expires ${expiration.format(new Date(key.expiresAt))}`;
    info.append(name, details);
    const actions = document.createElement('div');
    actions.className = 'key-actions';
    actions.append(
      button('replace', 'Replace key for ' + key.label, () => confirmChange('replace', key)),
      button('revoke', 'Revoke key for ' + key.label, () => confirmChange('revoke', key)),
    );
    row.append(info, actions);
    return row;
  }));
}

async function loadAgent() {
  get('create-button').disabled = true;
  get('key-error').textContent = '';
  get('retry-keys').hidden = true;
  if (!skillMarkdown) void loadSkill();
  try {
    await refresh();
  } catch (error) {
    get('keys').replaceChildren();
    get('empty').hidden = true;
    get('key-count').textContent = '';
    get('key-error').textContent = error.message;
    get('retry-keys').hidden = false;
  }
}

async function loadSkill() {
  if (loadingSkill) return;
  loadingSkill = true;
  get('copy-skill').disabled = true;
  skillMarkdown = '';
  get('retry-skill').hidden = true;
  get('skill-status').textContent = 'Loading skill...';
  get('skill-text').textContent = '';
  try {
    const response = await fetch(get('skill-link').href, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('text/markdown')) {
      throw new Error('Skill unavailable');
    }
    const markdown = await response.text();
    if (!/^---\r?\nname: finance-ledger\r?\n/.test(markdown) || !/^# Finance ledger\r?$/m.test(markdown)) {
      throw new Error('Unexpected skill content');
    }
    skillMarkdown = markdown;
    get('skill-text').textContent = skillMarkdown;
    get('skill-status').textContent = '';
    get('skill-status').removeAttribute('data-error');
    get('copy-skill').disabled = false;
  } catch {
    get('skill-status').textContent = 'Could not load the Markdown file. Retry to enable copying.';
    get('skill-status').setAttribute('data-error', '');
    get('retry-skill').hidden = false;
  } finally {
    loadingSkill = false;
  }
}

function confirmChange(action, key) {
  if (busy) return;
  const dialog = get('confirm');
  const title = action === 'replace' ? 'Replace' : 'Revoke';
  get('confirm-title').textContent = `${title} ${key.label}?`;
  get('confirm-action').textContent = `${title} key`;
  dialog.returnValue = '';
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'confirm') void mutate({ action, id: key.id });
  }, { once: true });
  dialog.showModal();
}

async function mutate(body) {
  if (busy) return;
  busy = true;
  try {
    const result = await api(body);
    clearSecret();
    if (result.secret && !get('dashboard').hidden) {
      get('secret').textContent = result.secret;
      get('secret-panel').hidden = false;
      get('secret-heading').focus();
    }
    if (body.action === 'create') get('create-key').reset();
    announce(body.action === 'revoke' ? 'Key revoked.' : 'New key ready to copy.');
    await refresh();
  } catch (error) {
    announce(error.message, true);
  } finally {
    busy = false;
  }
}

function copyAction(id, value, message, status = 'status') {
  const control = get(id);
  iconAction(control, 'copy');
  let reset;
  control.onclick = async () => {
    const result = get('copy-result');
    result.textContent = '';
    try {
      const text = value();
      if (!text) return;
      await navigator.clipboard.writeText(text);
      get(status).textContent = '';
      get(status).removeAttribute('data-error');
      result.textContent = message;
      control.classList.add('copied');
      clearTimeout(reset);
      reset = setTimeout(() => control.classList.remove('copied'), 1600);
    } catch {
      control.classList.remove('copied');
      if (status === 'skill-status') get('skill-preview').open = true;
      get(status).textContent = id === 'copy-bearer'
        ? 'Type "Bearer", add a space, then paste the key shown above.'
        : 'Select and copy the text manually.';
      get(status).setAttribute('data-error', '');
    }
  };
}

get('create-key').addEventListener('submit', event => {
  event.preventDefault();
  void mutate({ action: 'create', label: get('label').value });
});
get('retry-keys').onclick = loadAgent;
iconAction(get('skill-link'), 'download');
iconAction(get('retry-keys'), 'replace');
iconAction(get('dismiss-secret'), 'close');
get('retry-skill').onclick = loadSkill;
copyAction('copy-endpoint', () => config.endpoint, 'Server URL copied.', 'server-status');
copyAction('copy-config', () => get('config-json').textContent, 'JSON copied.', 'server-status');
copyAction('copy-skill', () => skillMarkdown, 'Markdown copied.', 'skill-status');
copyAction('copy-bearer', () => 'Bearer ' + get('secret').textContent, 'Header value copied.');
copyAction('copy-secret', () => get('secret').textContent, 'Key copied.');
function clearSecret() {
  get('secret-panel').querySelectorAll('.copied').forEach(control => control.classList.remove('copied'));
  get('secret').textContent = '';
  get('secret-panel').hidden = true;
  get('status').textContent = '';
}

get('dismiss-secret').addEventListener('click', () => {
  clearSecret();
  get('api-heading').setAttribute('tabindex', '-1');
  get('api-heading').focus();
});
get('sign-out').addEventListener('click', async () => {
  clearSecret();
  try {
    await window.Clerk.signOut({ redirectUrl: '/' });
  } catch { get('notice').textContent = 'Sign out failed. Try again.'; }
});

function loadScript(path, key) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.crossOrigin = 'anonymous';
    if (key) script.dataset.clerkPublishableKey = key;
    script.src = config.clerk.issuer + '/npm/@clerk/' + path;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Could not load sign-in.'));
    document.head.append(script);
  });
}

function endSession() {
  const link = document.createElement('a');
  link.href = '/';
  link.textContent = 'Sign in again';
  document.body.replaceChildren('Session ended. ', link);
  throw new Error('Session ended.');
}

async function start() {
  if (!config.clerk) {
    get('signin-status').textContent = 'Sign-in is unavailable.';
    return;
  }
  await loadScript('ui@1/dist/ui.browser.js');
  await loadScript('clerk-js@6/dist/clerk.browser.js', config.clerk.publishableKey);
  const clerk = window.Clerk;
  await clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
  session = clerk.session;
  if (!session) {
    get('signin-status').textContent = 'Sign in with your invited account.';
    clerk.mountSignIn(get('signin'), { routing: 'hash', forceRedirectUrl: '/', signUpForceRedirectUrl: '/' });
    return;
  }
  clerk.addListener(state => {
    if (state.session?.id !== session.id) {
      document.body.replaceChildren();
      location.replace('/');
    }
  });
  get('endpoint').textContent = config.endpoint;
  get('config-json').textContent = JSON.stringify({
    mcpServers: {
      'finance-mcp': { url: config.endpoint, headers: { Authorization: 'Bearer YOUR_API_KEY' } },
    },
  }, null, 2);
  get('session').hidden = true;
  openLedger((path, body, method) => api(body, '/api/ledger' + path, method), loadAgent);
}

void start().catch(error => {
  get('signin-status').textContent = error.message;
});
