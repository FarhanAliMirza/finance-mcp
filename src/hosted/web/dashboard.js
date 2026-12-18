const get = id => document.getElementById(id);
const config = window.financeConfig;
let session;
let busy = false;

function announce(message, error = false) {
  get('status').textContent = message;
  get('status').toggleAttribute('data-error', error);
}

async function api(body) {
  const token = await session.getToken();
  if (!token) throw new Error('Reload the page to sign in again.');
  const headers = { Authorization: 'Bearer ' + token };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/keys', {
    method: body ? 'POST' : 'GET', headers, cache: 'no-store', body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Please try again.');
  return result;
}

function button(label, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'quiet';
  element.textContent = label;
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
    actions.append(button('Replace', () => confirmChange('replace', key)), button('Revoke', () => confirmChange('revoke', key)));
    row.append(info, actions);
    return row;
  }));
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
    if (result.secret) {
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

async function copy(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    announce(message);
  } catch {
    announce('Select and copy the text manually.', true);
  }
}

get('create-key').addEventListener('submit', event => {
  event.preventDefault();
  void mutate({ action: 'create', label: get('label').value });
});
get('copy-endpoint').addEventListener('click', () => void copy(config.endpoint, 'Server URL copied.'));
get('copy-secret').addEventListener('click', () => void copy(get('secret').textContent, 'Key copied.'));
get('dismiss-secret').addEventListener('click', () => {
  get('secret').textContent = '';
  get('secret-panel').hidden = true;
  get('keys-heading').setAttribute('tabindex', '-1');
  get('keys-heading').focus();
});
get('sign-out').addEventListener('click', async () => {
  get('secret').textContent = '';
  try {
    await window.Clerk.signOut({ redirectUrl: '/' });
  } catch { announce('Sign out failed. Try again.', true); }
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

async function start() {
  if (!config.clerk) {
    get('signin-status').textContent = 'Key management is paused.';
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
      get('secret').textContent = '';
      get('dashboard').hidden = true;
      location.replace('/');
    }
  });
  get('sign-out').hidden = false;
  await refresh();
  get('session').hidden = true;
  get('dashboard').hidden = false;
  get('endpoint').textContent = config.endpoint;
}

void start().catch(error => {
  get('signin-status').textContent = error.message;
});
