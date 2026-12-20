import { ledgerCache } from './ledger-cache.js';
import { openCalendar, periodLabel } from './calendar.js';

const el = id => document.getElementById(id);
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const money = value => '₹' + Math.floor(Math.abs(value) / 100).toLocaleString('en-IN')
  + '.' + String(Math.abs(value % 100)).padStart(2, '0');
const date = (day, format = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', { ...format, timeZone: 'UTC' });
const monthTitle = month => date(month + '-01', { month: 'long', year: 'numeric' });
const option = (id, name, selected) =>
  `<option value="${escape(id)}" ${id === selected ? 'selected' : ''}>${escape(name)}</option>`;
const current = () => ({ range: { period: 'this_month' } });
const views = ['overview', 'expenses', 'budget', 'payments', 'agent', 'rules'];

const paths = {
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18',
  plus: 'M12 4v16M4 12h16',
  pencil: 'M4 16 16.5 3.5a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4',
  archive: 'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
  cash: 'M2 5h20v14H2zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M5 12h.5m13 0h.5',
  upi: 'M4 8V4h4m8 0h4v4m0 8v4h-4M8 20H4v-4M8 9h8l-3-3m3 9H8l3 3',
  bank: 'M2 9 12 3l10 6H2zm4 3v6m6-6v6m6-6v6M3 21h18',
  wallet: 'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h15V8m0 4h-5v4h5',
  prev: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  Food: 'M4 3v6q0 3 3 3t3-3V3M7 3v18M19 21V3q-5 3-5 11h5',
  Travel: 'M3 17V7q0-4 4-4h10q4 0 4 4v10H3Zm0-6h18M6 17v3m12-3v3M7 14h1m8 0h1',
  Utilities: 'M14 2 4 14h7l-1 8 10-12h-7z',
  Shopping: 'M4 7h16l1 14H3zM8 10V7a4 4 0 0 1 8 0v3',
  Entertainment: 'M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4zM14 6v2m0 3v2m0 3v2',
  Medical: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  Subscription: 'M3 11a9 9 0 0 1 16-5l2 3m0-6v6h-6M21 13a9 9 0 0 1-16 5l-2-3m0 6v-6h6',
  Gift: 'M3 8h18v4H3zM5 12v9h14v-9M12 21V8C4 8 5 2 8 3q3 0 4 5 1-5 4-5c3-1 4 5-4 5',
  Investment: 'M3 18 10 11l4 4 7-10m-7 0h7v7',
  Other: 'M3 6h18v13H3zM3 10h18M6 15h4',
};
function icon(category) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[category] ?? paths.Other}"/></svg>`;
}

function monthQuery(month, currentMonth) {
  if (!month || month === currentMonth) return current();
  const end = new Date(month + '-01T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { range: { period: 'custom', from: month + '-01', through: end.toISOString().slice(0,10) } };
}

const categoryColors = {
  Food: '#df7738', Travel: '#138c83', Utilities: '#8960c6', Shopping: '#3855cd',
  Medical: '#ce476b', Subscription: '#477999', Entertainment: '#d6a024',
  Gift: '#aa538e', Investment: '#66843c', Other: '#717988', Remaining: '#83cda3',
};

function percent(amount, total) {
  const share = amount / total * 100;
  if (amount > 0 && share < 0.1) return '<0.1%';
  if (amount < total && share > 99.9) return '>99.9%';
  return Number(share.toFixed(1)) + '%';
}

function categoryChart(summary, limit, select, openBudget) {
  const categories = [...summary.byCategory].sort((a, b) => b.totalPaise - a.totalPaise);
  const withinBudget = limit > 0 && summary.totalPaise <= limit;
  const remaining = withinBudget ? limit - summary.totalPaise : 0;
  const canSwitch = remaining > 0 && summary.totalPaise > 0;
  let useBudget = withinBudget;
  let total = useBudget ? limit : summary.totalPaise;
  if (remaining > 0) categories.push({ category: 'Remaining', totalPaise: remaining });
  const chart = el('categories');
  function ring(items, denominator, hidden = false) {
    let offset = 0;
    const slices = items.map(({ category, totalPaise }, i) => {
      const size = totalPaise / denominator * 100;
      const gap = items.length === 1 ? 0 : Math.min(.55, size / 8);
      const start = offset + gap / 2;
      offset += size;
      return `<circle data-index="${i}" cx="60" cy="60" r="50" pathLength="100"
        stroke="${categoryColors[category]}" stroke-dasharray="${size - gap} 100" stroke-dashoffset="-${start}"/>`;
    });
    return `<svg class="${hidden ? 'inactive' : ''}" viewBox="0 0 120 120" fill="none" stroke-width="17">${slices.join('')}</svg>`;
  }
  chart.innerHTML = `<div class="between"><h2 id="chart-title">${withinBudget ? 'Monthly budget' : 'Share of spending'}</h2>
    ${canSwitch ? `<div class="chart-mode" role="group" aria-label="Calculate percentages by">
      <button aria-pressed="true">Budget</button><button aria-pressed="false">Spending</button>
    </div>` : ''}</div>
    <div class="distribution">
      <div class="wheel" aria-hidden="true">
        ${ring(categories, total)}
        ${canSwitch ? ring(categories.slice(0, -1), summary.totalPaise, true) : ''}
        <div><strong id="share"></strong><span id="share-name"></span></div>
      </div>
      <div class="legend" role="group" aria-labelledby="chart-title">${categories.map(({category, totalPaise}, i) => `
        <button class="group category" data-index="${i}">
          <span class="swatch" style="background:${categoryColors[category]}"></span>
          <span>${escape(category)}</span><span dir="ltr">${escape(percent(totalPaise, total))}</span>
          <strong dir="ltr">${money(totalPaise)}</strong>
        </button>`).join('')}
      </div>
    </div>`;
  const arcs = chart.querySelectorAll('circle');
  const legend = chart.querySelector('.legend');
  const rows = legend.querySelectorAll('.category');
  // Reserve the budget layout when Spending hides the Remaining row.
  legend.style.setProperty('--row-count', rows.length);
  function updateEdges() {
    const { scrollTop, scrollHeight, clientHeight } = legend;
    legend.classList.toggle('more-above', scrollTop > 1);
    legend.classList.toggle('more-below', scrollHeight - clientHeight - scrollTop > 1);
  }
  legend.addEventListener('scroll', updateEdges, { passive: true });
  new ResizeObserver(updateEdges).observe(legend);
  legend.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const visible = legend.querySelectorAll('.category:not(.excluded)');
    const index = Number(event.target.dataset.index);
    let next;
    switch (event.key) {
      case 'ArrowDown': next = Math.min(index + 1, visible.length - 1); break;
      case 'ArrowUp': next = Math.max(index - 1, 0); break;
      case 'Home': next = 0; break;
      case 'End': next = visible.length - 1; break;
      default: return;
    }
    event.preventDefault();
    visible[next].focus();
  };
  function highlight(index) {
    const item = index == null && useBudget
      ? { category: 'Remaining', totalPaise: remaining }
      : categories[index ?? 0];
    el('share').textContent = percent(item.totalPaise, total);
    el('share-name').textContent = item.category;
    rows.forEach((row, i) => row.classList.toggle('highlighted', i === index));
    arcs.forEach(arc => arc.classList.toggle('dim', index != null && index !== Number(arc.dataset.index)));
  }
  highlight(null);
  const modes = chart.querySelectorAll('.chart-mode button');
  modes.forEach((button, i) => {
    button.onclick = () => {
      if (button.getAttribute('aria-pressed') === 'true') return;
      useBudget = i === 0;
      total = useBudget ? limit : summary.totalPaise;
      el('chart-title').textContent = useBudget ? 'Monthly budget' : 'Share of spending';
      modes.forEach(mode => mode.setAttribute('aria-pressed', mode === button));
      chart.querySelectorAll('.wheel svg').forEach((svg, j) => svg.classList.toggle('inactive', i !== j));
      rows.forEach((row, j) => {
        const item = categories[j];
        const excluded = !useBudget && item.category === 'Remaining';
        row.classList.toggle('excluded', excluded);
        if (!excluded) row.querySelector('span[dir]').textContent = percent(item.totalPaise, total);
      });
      updateEdges();
      highlight(null);
    };
  });
  const hover = matchMedia('(hover: hover) and (pointer: fine)');
  // Scrolling a focused row into view can fire pointer events under a still mouse.
  let keyboardFocus = false;
  legend.addEventListener('wheel', () => { keyboardFocus = false; }, { passive: true });
  for (const target of chart.querySelectorAll('[data-index]')) {
    const index = Number(target.dataset.index);
    target.onpointerenter = event => {
      if (!keyboardFocus && hover.matches && event.pointerType !== 'touch') highlight(index);
    };
    target.onpointermove = event => {
      if (keyboardFocus && hover.matches && event.pointerType !== 'touch') {
        keyboardFocus = false;
        highlight(index);
      }
    };
    target.onpointerleave = () => { if (!keyboardFocus) highlight(null); };
    target.onfocus = () => {
      keyboardFocus = target.matches(':focus-visible');
      highlight(index);
    };
    target.onblur = () => {
      keyboardFocus = false;
      highlight(null);
    };
    target.onclick = categories[index].category === 'Remaining' ? openBudget : () => select(categories[index].category);
  }
}

function paise(raw) {
  const [whole, fraction = ''] = raw.trim().split('.');
  const value = Number(whole + fraction.padEnd(2, '0'));
  if (!/^\d+(\.\d{1,2})?$/.test(raw.trim()) || !Number.isSafeInteger(value)) {
    throw new Error('Enter a rupee amount with up to two decimal places.');
  }
  return value;
}

export function openLedger(api, loadAgent) {
  const { read, write, clear } = ledgerCache(api);
  const displayed = new Map();
  const root = document.documentElement;
  const line = document.createElement('span');
  line.className = 'nav-line';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const stopLine = () => line.getAnimations().forEach(animation => animation.cancel());
  reduced.addEventListener('change', stopLine);
  document.addEventListener('pointerdown', () => root.setAttribute('data-pointer', ''), true);
  document.addEventListener('keydown', () => {
    root.removeAttribute('data-pointer');
    stopLine();
  }, true);

  function markView() {
    const previous = line.getBoundingClientRect();
    for (const link of document.querySelectorAll('a[href^="?view="]')) {
      if (link.search === '?view=' + view) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    const active = el('nav').querySelector('[aria-current]');
    if (active === line.parentElement) return;
    stopLine();
    if (!active) return line.remove();
    active.append(line);
    if (!previous.width || reduced.matches || !root.hasAttribute('data-pointer')) return;
    const next = line.getBoundingClientRect();
    if (!next.width || previous.top !== next.top) return;
    line.animate([
      { transform: `translateX(${previous.left - next.left}px) scaleX(${previous.width / next.width})` },
      { transform: 'none' },
    ], { duration: 250, easing: getComputedStyle(root).getPropertyValue('--ease-in-out').trim() });
  }

  const header = document.querySelector('.masthead');
  const wide = matchMedia('(min-width: 55.01rem)');
  function placeNavigation() {
    if (wide.matches) el('tools').before(el('nav'));
    else el('tools').after(el('nav'));
  }
  placeNavigation();
  wide.addEventListener('change', placeNavigation);
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--header', header.offsetHeight + 'px');
  }).observe(header);
  const page = el('ledger');
  const dialog = el('editor');
  let context, view, month, generation = 0, options = [], tags = [], filters = current();
  const name = id => options.find(item => item.id === id)?.name ?? 'Unspecified';
  const today = () => context.today.slice(0, 7);
  const active = () => options.filter(o => !o.archived);
  const notice = text => { el('notice').textContent = text; };
  const run = fn => async event => {
    try { await fn(event); } catch (error) {
      if (dialog.open) el('form-error').textContent = error.message;
      else notice(error.message);
    }
  };

  function navigate(next, query = current(), selectedMonth) {
    history.pushState(null, '', '?view=' + next);
    filters = query;
    month = selectedMonth;
    notice('');
    window.scrollTo(0, 0);
    load();
  }

  document.addEventListener('click', event => {
    const link = event.target.closest('a[href^="?view="]');
    if (!event.target.closest('summary')) el('account').open = false;
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    navigate(link.search.slice(6));
  });
  window.addEventListener('popstate', () => {
    filters = current();
    month = undefined;
    notice('');
    load();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !dialog.open && !page.contains(document.activeElement)) load(true);
  });
  el('add').onclick = run(async () => {
    context = await read('/context');
    if (!dialog.open) expenseForm();
  });

  async function load(quiet = false) {
    const id = ++generation;
    const requested = new URLSearchParams(location.search).get('view');
    view = ['keys', 'mcp'].includes(requested) ? 'agent' : views.includes(requested) ? requested : 'overview';
    if (!quiet) {
      dialog.close();
      el('secret').textContent = '';
      el('secret-panel').hidden = true;
      for (const status of ['status', 'skill-status', 'server-status']) el(status).textContent = '';
      page.replaceChildren();
    }
    el('nav').hidden = el('tools').hidden = false;
    el('add').disabled = !context;
    page.hidden = view === 'agent';
    el('dashboard').hidden = !page.hidden;
    markView();
    if (view === 'agent') void loadAgent();
    // Cache hits finish before the next paint. Only show placeholders on slower reads.
    const loading = !quiet && view !== 'agent' && setTimeout(() => {
      if (id === generation) page.replaceChildren(el('ledger-loading').content.cloneNode(true));
    }, 160);
    try {
      const home = view === 'overview';
      const spending = home || view === 'expenses';
      const query = home ? monthQuery(month, context?.today.slice(0, 7)) : filters;
      const [ctx, catalog, rules, budget, summary, list, tagCatalog] = await Promise.all([
        read('/context'), read('/payment-options?includeArchived=true'),
        view === 'rules' && read('/rules'),
        (home || view === 'budget') && read('/budget' + (month ? '?month=' + month : '')),
        spending && read('/expenses/summary', query),
        spending && read('/expenses/query', { ...query, limit: 25 }),
        spending && read('/tags?includeArchived=true'),
      ]);
      if (id !== generation) return;
      context = ctx;
      options = catalog.options;
      displayed.clear();
      el('add').disabled = false;
      if (view === 'agent') return;
      if (view === 'payments') return payments();
      if (view === 'rules') return rulesPage(rules.rules);
      if (view === 'budget') return budgetPage(budget);
      tags = tagCatalog.tags;
      if (home) overview(summary, list, budget);
      else historyPage(summary, list, id);
    } catch (error) {
      if (id !== generation) return;
      if (view === 'agent') return notice(error.message);
      page.innerHTML = `<p role="alert">${escape(error.message)}</p><button id="retry">Retry</button>`;
      el('retry').onclick = () => load();
    } finally {
      clearTimeout(loading);
    }
  }

  function pace(b) {
    if (!b.pace) return '';
    const { message, dailyAllowancePaise, daysLeft } = b.pace;
    return `<div class="pace">${escape(message)}
      ${b.remainingPaise > 0 ? `<strong>${money(dailyAllowancePaise)} ${daysLeft === 1 ? 'for today' : 'per day including today'}</strong>` : ''}</div>`;
  }

  const splitTags = value => value.split(',').map(t => t.trim()).filter(Boolean);
  const tagInput = (names = [], required = false) => `<label>Tags (${required ? 'required for all dates' : 'optional'})<input name="tags" autocomplete="off" ${required ? 'required' : ''}
    placeholder="Delhi, Friends" value="${escape(names.join(', '))}"></label>`;
  const tagLabel = t => `<span class="tag-label"><i style="background:${t.color}"></i>${escape(t.name)}</span>`;

  function recentTags() {
    const start = new Date(today() + '-01T00:00:00Z');
    start.setUTCMonth(start.getUTCMonth() - 1);
    const cutoff = start.toISOString().slice(0, 10);
    const recent = tags.filter(t => !t.archived && t.lastUsed >= cutoff).slice(0, 5);
    if (!recent.length) return '';
    return `<section class="recent-tags"><div class="between"><h2>Recent tags</h2><small>All-time spending</small></div>
      <div class="tag-list">${recent.map(t => `<button class="quiet" data-tag="${t.id}">
        ${tagLabel(t)} <strong>${money(t.totalPaise)}</strong></button>`).join('')}</div></section>`;
  }

  function manageTags() {
    const buttons = tags.map(t => `<button class="group" type="button" data-edit-tag="${t.id}">
      <span class="between">${tagLabel(t)} <small>${t.archived ? 'Archived' : money(t.totalPaise)}</small></span></button>`).join('');
    dialog.innerHTML = `<h2 id="editor-title">Manage tags</h2>${buttons}
      <div class="dialog-actions"><button id="close-tags">Done</button></div>`;
    if (!dialog.open) dialog.showModal();
    el('close-tags').onclick = () => dialog.close();
    for (const button of dialog.querySelectorAll('[data-edit-tag]')) {
      button.onclick = () => editTag(tags.find(t => t.id === button.dataset.editTag));
    }
  }

  function editTag(t) {
    const targets = tags.filter(other => !other.archived && other.id !== t.id);
    const path = '/tags/' + t.id;
    const form = edit('Edit tag', `
      <label>Name<input name="name" maxlength="80" required value="${escape(t.name)}"></label>
      <label>Colour<input type="color" name="color" value="${t.color}"></label>
      <label>Status<select name="status">${option('active','Active',t.archived ? '' : 'active')}
        ${option('archived','Archived',t.archived ? 'archived' : '')}</select></label>
      ${targets.length ? '<button type="button" class="text" id="merge">Merge into another tag</button>' : ''}`,
    'Save tag', async ({ name, color, status }) => {
      await write(path, { name, color, archived: status === 'archived' }, 'PATCH');
      if (filters.tags) filters.tags = filters.tags.map(n => n === t.name ? name.trim() : n);
      return { message: 'Tag saved.' };
    });
    if (targets.length) form.querySelector('#merge').onclick = () => {
      edit('Merge ' + t.name, `<label>Keep this tag<select name="mergeInto" required>
        <option value="">Choose a tag</option>${targets.map(x => option(x.id,x.name)).join('')}</select></label>
        <p>All expenses tagged ${escape(t.name)} will move to the chosen tag. This cannot be undone.</p>`,
      'Merge tags', async ({ mergeInto }) => {
        await write(path, { mergeInto }, 'PATCH');
        if (filters.tags) filters.tags = [...new Set(filters.tags.map(n => n === t.name ? targets.find(x => x.id === mergeInto).name : n))];
        return { message: 'Tags merged.' };
      }, true);
    };
  }

  function bulkTags() {
    const selected = [...page.querySelectorAll('[data-select]:checked')];
    if (!selected.length) return notice('Select expenses to tag first.');
    if (selected.length > 100) return notice('Select up to 100 expenses at a time.');
    const preview = selected.map(input => `<li>${escape(input.getAttribute('aria-label'))}</li>`).join('');
    edit('Review ' + selected.length + ' selected', `<ul class="tag-preview">${preview}</ul>
      <label>Action<select name="action"><option value="add">Add tags</option><option value="remove">Remove tags</option></select></label>
      <label>Tags<input name="tags" required autocomplete="off" placeholder="Delhi, Friends"></label>`,
    'Confirm changes', async values => {
      const names = splitTags(values.tags);
      if (!names.length) throw new Error('Enter a tag name.');
      await write('/expenses/tags', { action: values.action, tags: names, confirmed: true,
        expenseIds: selected.map(input => input.dataset.select) });
      return { message: 'Tags updated.' };
    });
  }

  function budgetBar(b) {
    if (b.limitPaise === null) return '<p>No budget set for this month.</p>';
    const over = b.remainingPaise < 0;
    return `<div class="between"><span>Budget of ${money(b.limitPaise)}</span>
      <strong class="${over ? 'danger' : ''}">${money(b.remainingPaise)} ${over ? 'over budget' : 'left'}</strong></div>
      ${b.limitPaise ? `<progress aria-label="Budget used" max="${b.limitPaise}" value="${b.spentPaise}"></progress>` : ''}`;
  }

  function rows(entries) {
    for (const entry of entries) displayed.set(String(entry.id), entry);
    return entries.map(e => `${view === 'expenses' ? `<div class="select-entry"><input type="checkbox" data-select="${e.id}"
      aria-label="${escape(date(e.date) + ' · ' + e.description + ' · ' + money(e.amountPaise))}">` : ''}<button class="entry" data-entry="${escape(e.id)}">
      <span class="purchase">${icon(e.category)}<span><strong>${escape(e.description)}</strong>
      <small>${escape(e.category)} · ${escape(name(e.paymentMethodId))}${e.paymentSubMethodId ? ' / ' + escape(name(e.paymentSubMethodId)) : ''}</small>
      <time>${date(e.date)}</time>${e.tags?.length ? `<span class="entry-tags">${e.tags.map(n => {
        const t = tags.find(item => item.name === n);
        return t ? tagLabel(t) : escape(n);
      }).join(' ')}</span>` : ''}</span></span><strong dir="ltr">${money(e.amountPaise)}</strong></button>${view === 'expenses' ? '</div>' : ''}`).join('');
  }

  function overview(s, list, b) {
    const previousMonth = page.querySelector('.summary')?.dataset.month;
    const spendingSelected = page.querySelector('.chart-mode button:last-child[aria-pressed=true]');
    const focusedMonthButton = page.querySelector('.period button:focus')?.id;
    const showChart = s.totalPaise > 0 || b.limitPaise > 0;
    const openBudget = () => navigate('budget', current(), b.month === today() ? undefined : b.month);
    page.innerHTML = `<section class="summary" data-month="${b.month}">
      <div class="balance">
      <div class="period"><h1>${monthTitle(b.month)}</h1>
      <button id="prev" aria-label="Previous month" ${b.month === '0001-01' ? 'disabled' : ''}>${icon('prev')}</button>
      <button id="next" aria-label="Next month" ${b.month === today() ? 'disabled' : ''}>${icon('next')}</button></div>
      <strong class="amount" dir="ltr">${money(s.totalPaise)}</strong>
      <p>${s.count ? 'Spent across ' + s.count + (s.count === 1 ? ' expense' : ' expenses') : 'Total spent'}</p>
      <div class="budget-link"><div class="between">
        ${b.limitPaise === null ? '<p>No budget set for this month.</p>' : `
        <div class="remaining ${b.remainingPaise < 0 ? 'danger' : ''}"><strong dir="ltr">${money(b.remainingPaise)}</strong>
        ${b.remainingPaise < 0 ? 'over budget' : 'left'}</div>`}
        <button class="text" id="budget-link">${b.limitPaise === null && b.month === today() ? 'Set monthly budget' : 'View budget'}</button>
      </div>
      ${b.limitPaise === null ? '' : `
        ${b.limitPaise > 0 ? `<progress aria-label="Budget used" max="${b.limitPaise}" value="${b.spentPaise}"></progress>` : ''}
        <p>${b.limitPaise > 0 ? escape(percent(b.spentPaise, b.limitPaise)) + ' of ' + money(b.limitPaise) + ' used' : 'Budget of ' + money(b.limitPaise)}</p>`}
      ${pace(b)}</div>
      </div>
      ${showChart ? '<section id="categories"></section>' : '<div class="empty"><h2>No expenses this month</h2><p>Use Add expense to record a purchase.</p></div>'}
      </section>
      ${b.month === today() ? recentTags() : ''}
      <div class="columns" ${s.count ? '' : 'hidden'}><section>
      <div class="between section-head"><h2>Recent expenses</h2><button class="text" id="all">View all</button></div>
      ${rows(list.expenses.slice(0, 5)) || '<p>No purchases to show.</p>'}
      </section><aside>
      <div class="between section-head"><h2>Payment methods</h2></div>
      <div id="groups"></div></aside></div>`;
    for (const button of page.querySelectorAll('[data-tag]')) {
      button.onclick = () => navigate('expenses', { tags: [tags.find(t => t.id === button.dataset.tag).name] });
    }
    if (showChart) categoryChart(s, b.limitPaise, category => {
      navigate('expenses', { ...monthQuery(b.month, today()), category });
    }, openBudget);
    if (spendingSelected) page.querySelector('.chart-mode button:last-child')?.click();
    if (previousMonth && previousMonth !== b.month) {
      page.querySelector('.wheel')?.classList.add('month-change');
      el('groups').classList.add('month-change');
      if (focusedMonthButton) {
        const control = el(focusedMonthButton);
        (control.disabled ? el(focusedMonthButton === 'next' ? 'prev' : 'next') : control).focus({ preventScroll: true });
      }
    }
    function shift(delta) {
      const start = new Date(s.from + 'T00:00:00Z');
      start.setUTCMonth(start.getUTCMonth() + delta);
      const selected = start.toISOString().slice(0,7);
      month = selected === today() ? undefined : selected;
      notice('');
      load(true);
    }
    el('prev').onclick = () => shift(-1);
    el('next').onclick = () => shift(1);
    el('all').onclick = () => navigate('expenses', monthQuery(b.month, today()));
    el('budget-link').onclick = openBudget;
    function paymentsBreakdown() {
      if (!s.totalPaise) return;
      const groups = el('groups');
      const colors = ['#344fcb', '#078778', '#c7800b', '#915bc1', '#d75171', '#527491'];
      const methods = [...s.byPaymentMethod].sort((a, b) => b.totalPaise - a.totalPaise);
      methods.forEach((method, i) => {
        const children = s.byPaymentSubMethod.filter(x => x.paymentMethodId === method.paymentMethodId)
          .sort((a, b) => b.totalPaise - a.totalPaise);
        const row = document.createElement('section');
        row.className = 'payment-row';
        row.innerHTML = `<button class="between text payment-heading"><span>${escape(method.name)}</span>
          <strong dir="ltr">${money(method.totalPaise)}</strong></button>
          <div class="payment-bar" aria-hidden="true"></div><div class="payment-legend"></div>`;
        groups.append(row);
        const heading = row.querySelector('button');
        const bar = row.querySelector('.payment-bar');
        const legend = row.querySelector('.payment-legend');
        const open = child => navigate('expenses', { ...monthQuery(b.month, today()),
          paymentMethodId: method.paymentMethodId, paymentSubMethodId: child?.paymentSubMethodId });
        heading.onclick = () => open();

        function addSegment(amount, color, child) {
          const segment = document.createElement('span');
          segment.style.flexGrow = amount;
          segment.style.backgroundColor = color;
          bar.append(segment);
          if (!children.length) {
            segment.onclick = heading.onclick;
            segment.style.cursor = 'pointer';
            return;
          }
          const key = document.createElement(child ? 'button' : 'span');
          key.className = 'text payment-key';
          const name = child?.name ?? 'Others';
          const share = percent(amount, method.totalPaise);
          key.innerHTML = `<i style="background:${color}"></i>${escape(name)} <small>${escape(share)}</small>`;
          key.title = segment.title = money(amount);
          legend.append(key);
          if (child) {
            segment.style.cursor = 'pointer';
            key.setAttribute('aria-label', `${method.name} / ${name}, ${share}, ${money(amount)}`);
            key.onclick = segment.onclick = () => open(child);
          }
          function highlight(active) {
            segment.classList.toggle('selected', active);
            key.classList.toggle('selected', active);
          }
          for (const target of [key, segment]) {
            target.onpointerenter = event => {
              if (event.pointerType !== 'touch') highlight(true);
            };
            target.onpointerleave = () => highlight(false);
          }
          key.onfocus = () => highlight(true);
          key.onblur = () => highlight(false);
        }
        let direct = method.totalPaise;
        children.forEach((child, j) => {
          direct -= child.totalPaise;
          addSegment(child.totalPaise, colors[(i + j) % colors.length], child);
        });
        if (direct) addSegment(direct, children.length ? '#cbd2e1' : colors[i % colors.length]);
      });
    }
    paymentsBreakdown();
  }

  function historyPage(s, list, id) {
    const range = filters.range ?? { period: 'all' };
    const chips = [];
    function chip(key, label) {
      chips.push(`<button class="filter-chip" data-remove="${key}" aria-label="Remove ${escape(label)}">
        <span>${escape(label)}</span><span aria-hidden="true">?</span></button>`);
    }
    if (filters.category) chip('category', filters.category);
    if (filters.paymentMethodId !== undefined || filters.paymentSubMethodId) {
      const method = name(filters.paymentMethodId);
      chip('payment', filters.paymentSubMethodId ? method + ' / ' + name(filters.paymentSubMethodId) : method);
    }
    if (filters.descriptionContains) chip('descriptionContains', '?' + filters.descriptionContains + '?');
    if (filters.tags?.length) {
      const joiner = filters.tagMatch === 'all' ? ' and ' : ' or ';
      chip('tags', filters.tags.join(joiner));
    }
    page.innerHTML = `<div class="between"><h1>Expenses</h1>${tags.length ? '<button class="text" id="manage-tags">Manage tags</button>' : ''}</div>
      <div id="filters">
        <button id="period-picker" aria-haspopup="dialog">${icon('calendar')}${periodLabel(range)}</button>
        <button id="add-filter" class="quiet" aria-haspopup="dialog">${icon('plus')}Add Filter</button>
        ${chips.join('')}${chips.length ? '<button class="text" id="clear">Clear filters</button>' : ''}
      </div>
      <div class="between section-head"><h2>${s.count} ${s.count === 1 ? 'expense' : 'expenses'}</h2><strong>${money(s.totalPaise)}</strong></div>
      <div class="between"><p>${filters.range ? date(s.from) + ' to ' + date(s.through) : 'All dates'}</p>
      ${s.count ? '<button class="text" id="bulk-tags">Tag selected</button>' : ''}</div>
      ${filters.tags && s.count ? `<div class="tag-list">${s.byCategory.map(c => `<span>${escape(c.category)} · ${money(c.totalPaise)}</span>`).join('')}</div>` : ''}
      <div id="entries">${rows(list.expenses) || '<p>No matches. Try another period or clear the filters.</p>'}</div>
      <button id="more" class="quiet" ${list.nextOffset === null ? 'hidden' : ''}>Load more</button>`;
    if (tags.length) el('manage-tags').onclick = manageTags;
    if (s.count) el('bulk-tags').onclick = bulkTags;
    function update(next) {
      filters = next;
      notice('');
      load();
    }
    el('period-picker').onclick = () => openCalendar(dialog, range, context.today, icon, selected => {
      if (selected.period === 'all' && !filters.tags?.length) return showFilters(selected);
      update({ ...filters, range: selected.period === 'all' ? undefined : selected });
    });
    el('add-filter').onclick = () => showFilters(range);
    if (chips.length) el('clear').onclick = () => update({ range: filters.range ?? current().range });
    for (const button of page.querySelectorAll('#filters [data-remove]')) {
      button.onclick = () => {
        const next = { ...filters };
        const key = button.dataset.remove;
        if (key === 'payment') {
          delete next.paymentMethodId;
          delete next.paymentSubMethodId;
        } else {
          delete next[key];
          if (key === 'tags') {
            delete next.tagMatch;
            next.range ??= current().range;
          }
        }
        update(next);
      };
    }
    function showFilters(selected) {
      dialog.innerHTML = `<form><h2 id="editor-title">Filter expenses</h2>
          <label>Category<select name="category"><option value="">All categories</option>${context.categories.map(c => option(c,c,filters.category)).join('')}</select></label>
          <label>Payment<select name="payment"><option value="">All payments</option>${option('none','Unspecified',filters.paymentMethodId === null ? 'none' : '')}
          ${options.map(o => option(o.id, (o.parentId ? name(o.parentId) + ' / ' : '') + o.name + (o.archived ? ' (archived)' : ''),filters.paymentSubMethodId ?? filters.paymentMethodId)).join('')}</select></label>
          <label>Description<input type="search" maxlength="500" name="search" placeholder="Search expenses" value="${escape(filters.descriptionContains ?? '')}"></label>
          ${tagInput(filters.tags, selected.period === 'all')}
          <label>Match<select name="tagMatch">${option('any','Any tag',filters.tagMatch)}${option('all','All tags',filters.tagMatch)}</select></label>
          <div class="dialog-actions"><button type="button" class="quiet">Cancel</button><button>Apply</button></div>
        </form>`;
      const form = dialog.querySelector('form');
      const fields = form.elements;
      fields.tags.oninput = () => {
        fields.tags.setCustomValidity('');
        fields.tagMatch.parentElement.hidden = splitTags(fields.tags.value).length < 2;
      };
      fields.tags.oninput();
      form.querySelector('.quiet').onclick = () => dialog.close();
      form.onsubmit = event => {
        event.preventDefault();
        const { payment, search, category, tags: rawTags, tagMatch } = Object.fromEntries(new FormData(form));
        const chosen = options.find(o => o.id === payment);
        const names = splitTags(rawTags);
        if (selected.period === 'all' && !names.length) {
          fields.tags.setCustomValidity('Choose a tag to search all dates.');
          return fields.tags.reportValidity();
        }
        dialog.close();
        update({ range: selected.period === 'all' ? undefined : selected,
          ...(names.length ? { tags: names, tagMatch } : {}), category: category || undefined,
          descriptionContains: search.trim() || undefined,
          paymentMethodId: payment === 'none' ? null : chosen?.parentId ?? chosen?.id,
          paymentSubMethodId: chosen?.parentId ? payment : undefined });
      };
      dialog.showModal();
      if (selected.period === 'all') fields.tags.focus();
    }
    const more = el('more');
    more.onclick = run(async () => {
      more.disabled = true;
      try {
        list = await read('/expenses/query', { ...filters, offset: list.nextOffset });
        if (id !== generation) return;
        el('entries').insertAdjacentHTML('beforeend', rows(list.expenses));
        more.hidden = list.nextOffset === null;
      } finally { more.disabled = false; }
    });
  }

  function edit(title, content, action, save, destructive = false) {
    dialog.innerHTML = `<form><h2 id="editor-title">${escape(title)}</h2>${content}
      <p id="form-error" role="alert"></p>
      <div class="dialog-actions"><button type="button" class="quiet" id="cancel" ${destructive ? 'autofocus' : ''}>Cancel</button>
      <button class="${destructive ? 'remove' : ''}">${action}</button></div></form>`;
    const form = dialog.querySelector('form');
    el('cancel').onclick = () => dialog.close();
    form.onsubmit = run(async event => {
      event.preventDefault();
      const submit = form.querySelector('.dialog-actions button:last-child');
      if (submit.disabled) return;
      submit.disabled = true;
      el('form-error').textContent = '';
      try {
        const result = await save(Object.fromEntries(new FormData(form)));
        if (!dialog.contains(form)) return;
        dialog.close();
        displayed.clear();
        void load(true);
        notice(result.message);
        if (result.id) {
          const link = document.createElement('button');
          link.className = 'text';
          link.dataset.entry = result.id;
          link.textContent = 'Open expense';
          el('notice').append(' ', link);
        }
      } finally { submit.disabled = false; }
    });
    if (!dialog.open) dialog.showModal();
    form.querySelector('[autofocus], input')?.focus();
    return form;
  }

  const amountField = amount => `<label>Amount in rupees<input name="amount" required inputmode="decimal"
    placeholder="0.00" value="${amount == null ? '' : money(amount).slice(1).replaceAll(',','')}"></label>`;

  async function checkExpense(e) {
    const latest = await api('/expenses/' + e.id);
    if (Object.keys(e).some(key => JSON.stringify(latest.expense[key]) !== JSON.stringify(e[key]))) {
      clear();
      displayed.clear();
      void load(true);
      throw new Error('This expense changed. Close this form and reopen the expense to review it.');
    }
  }

  function expenseForm(e) {
    const methods = options.filter(o => !o.parentId && (!o.archived || o.id === e?.paymentMethodId));
    let pending;
    const form = edit(e ? 'Edit expense' : 'Add expense', `
      ${amountField(e?.amountPaise)}
      <label>Description<input name="description" maxlength="500" placeholder="What did you buy?" required value="${escape(e?.description ?? '')}"></label>
      <div class="pair">
      <label>Category<select name="category" required><option value="">Choose category</option>${context.categories.map(c => option(c,c,e?.category)).join('')}</select></label>
      <label>Expense date<input type="date" name="date" required value="${e?.date ?? context.today}"></label></div>
      ${tagInput(e?.tags)}
      <label>Payment method<select name="method" required><option value="">How did you pay?</option>
      ${methods.map(o => option(o.id,o.name + (o.archived ? ' (archived)' : ''),e?.paymentMethodId)).join('')}
      ${option('skip','Skip payment method',e?.paymentMethodId === null ? 'skip' : '')}</select></label>
      <label>Sub-method<select name="sub"></select></label>
      ${e ? '<button type="button" id="delete" class="text danger">Delete expense</button>' : ''}`,
    e ? 'Save changes' : 'Save expense', async values => {
      const data = { tags: splitTags(values.tags), amountPaise: paise(values.amount), description: values.description.trim(),
        date: values.date, category: values.category, paymentMethodId: values.method === 'skip' ? null : values.method,
        paymentSubMethodId: values.sub || null };
      if (!data.amountPaise) throw new Error('Enter an amount above zero.');
      if (!data.description) throw new Error('Enter a description.');
      let result;
      if (e) {
        const changes = Object.fromEntries(Object.entries(data).filter(([k,v]) => JSON.stringify(v) !== JSON.stringify(e[k])));
        if (!Object.keys(changes).length) throw new Error('Change a field before saving.');
        await checkExpense(e);
        result = await write('/expenses/' + e.id, { changes }, 'PATCH');
      } else {
        const payload = JSON.stringify(data);
        if (pending && pending.payload !== payload) throw new Error('Check history before submitting different details.');
        pending ??= { payload, requestKey: crypto.randomUUID() };
        try {
          result = await write('/expenses', { ...data, requestKey: pending.requestKey });
        } catch (error) {
          if (error.status === 400 || error.code === 'tag_archived' || error.code?.startsWith('invalid_payment')) pending = undefined;
          if (error.name === 'TimeoutError' || error instanceof TypeError) {
            throw new Error('We could not confirm the save. Retry with the same details or check Expenses.');
          }
          throw error;
        }
        if (result.replayed) result = await api('/expenses/' + result.expense.id);
      }
      return { message: money(result.expense.amountPaise) + ' saved.', id: result.expense.id };
    });
    const { method, sub } = form.elements;
    function children(selected) {
      const items = options.filter(o => o.parentId === method.value && (!o.archived || o.id === selected));
      sub.parentElement.hidden = !items.length;
      sub.innerHTML = '<option value="">None</option>' + items.map(o => option(o.id,o.name,selected)).join('');
    }
    method.onchange = () => children();
    children(e?.paymentSubMethodId);
    if (e) el('delete').onclick = run(async () => {
      await checkExpense(e);
      edit('Delete expense?', `<p>${escape(e.description)} · ${date(e.date)} · ${money(e.amountPaise)}</p>`,
        'Delete expense', async () => {
          await checkExpense(e);
          await write('/expenses/' + e.id + '/delete', { confirmed: true });
          return { message: 'Expense deleted.' };
        }, true);
    });
  }

  document.addEventListener('click', run(async event => {
    const id = event.target.closest('[data-entry]')?.dataset.entry;
    if (id) expenseForm(displayed.get(id) ?? (await api('/expenses/' + id)).expense);
  }));

  function rulesPage(rules) {
    const status = r => r.archived ? 'Paused (archived tag)' : r.through < context.today ? 'Ended'
      : r.from > context.today ? 'Upcoming' : 'Active';
    page.innerHTML = `<section class="narrow rules">
      <div class="between"><h1>Tagging rules</h1><button id="new-rule">+ New rule</button></div>
      <p>All connected agents add every matching tag. The expense date counts, even for late entries. Website entries stay manual.</p>
      ${rules.map((r, i) => `<article class="between">
        <div><strong>${tagLabel({ name: r.tag, color: r.color })}</strong> &middot; ${escape(r.categories.join(', ') || 'All categories')}
        <p>${date(r.from)} ? ${date(r.through)} &middot; ${status(r)}</p></div>
        <div class="between"><button class="quiet" data-extend="${i}">Extend</button>
        <button class="quiet" data-remove="${i}">Remove</button></div></article>`).join('') ||
        '<div class="empty"><h2>No rules yet</h2><p>Create a rule here or ask your agent to tag a trip through its last day.</p></div>'}
      </section>`;
    el('new-rule').onclick = () => {
      const form = edit('New tagging rule', `
        <label>Tag<input required name="tag" maxlength="80" pattern="[^,]+" placeholder="Delhi"></label>
        <label>From<input required type="date" name="from" value="${context.today}"></label>
        <label>Through<input required type="date" name="through" min="${context.today}"></label>
        <fieldset class="rule-scope"><legend>Categories (leave blank for all)</legend>
          ${context.categories.map(c => `<label><input type="checkbox" name="category" value="${c}">${c}</label>`).join('')}
        </fieldset>`, 'Create rule', async ({ tag, from, through }) => {
        await write('/rules', { tag, from, through, categories: new FormData(form).getAll('category') });
        return { message: 'Tagging rule saved.' };
      });
      form.elements.from.oninput = () => { form.elements.through.min = form.elements.from.value; };
    };
    for (const button of page.querySelectorAll('[data-extend]')) {
      const r = rules[button.dataset.extend];
      button.onclick = () => edit('Extend ' + r.tag, `<p>Currently through ${date(r.through)}</p>
        <label>New end date<input required type="date" name="through" min="${r.through}"></label>`,
      'Extend rule', async values => {
        await write('/rules/' + r.id, values, 'PATCH');
        return { message: 'Rule extended.' };
      });
    }
    for (const button of page.querySelectorAll('[data-remove]')) {
      const r = rules[button.dataset.remove];
      button.onclick = () => edit('Remove rule for ' + r.tag + '?',
        '<p>All agents will stop using this rule. Existing expense tags will stay in place.</p>',
        'Remove rule', async () => {
          await write('/rules/' + r.id + '/remove', {});
          return { message: 'Rule removed.' };
        }, true);
    }
  }

  function budgetPage(b) {
    page.innerHTML = `<div class="narrow"><h1>Budget</h1>
      <label>Month<input id="month" type="month" value="${b.month}" max="${today()}"></label>
      <section class="statement"><h2>${monthTitle(b.month)}</h2>
      <strong class="amount">${money(b.spentPaise)}</strong><p>Spent this month</p>
      ${budgetBar(b)}${pace(b)}${b.effectiveMonth ? `<p>Limit since ${monthTitle(b.effectiveMonth)}</p>` : ''}</section>
      <div class="between"><button id="limit">${b.month !== today() ? 'Return to current month' : b.limitPaise === null ? 'Set monthly budget' : 'Change budget'}</button>
      <button id="show" class="text">View expenses</button></div></div>`;
    el('month').onchange = event => {
      if (!event.target.validity.valid) return;
      month = event.target.value;
      load();
    };
    el('show').onclick = () => {
      navigate('expenses', monthQuery(b.month, today()));
    };
    el('limit').onclick = () => {
      if (b.month !== today()) { month = undefined; return load(); }
      edit('Monthly budget', amountField(b.limitPaise) +
        `<p>This limit applies from ${monthTitle(b.month)} until you change it. Earlier months keep their limits.</p>`,
        'Save budget', async values => {
          await write('/budget', { amountPaise: paise(values.amount) }, 'PUT');
          return { message: 'Budget saved.' };
        });
    };
  }

  const expandedMethods = new Set();
  function payments() {
    const symbols = new Map([['cash', 'cash'], ['credit', 'Other'], ['upi', 'upi'], ['bank-transfer', 'bank']]);
    function actions(o) {
      const action = (key, symbol, text) => {
        const label = escape(text + ' ' + o.name);
        return `<button data-${key}="${o.id}" aria-label="${label}" title="${label}">${icon(symbol)}</button>`;
      };
      return `<div class="method-actions">
        ${o.parentId ? '' : action('child', 'plus', 'Add submethod to')}
        ${action('rename', 'pencil', 'Rename')}${action('archive', 'archive', 'Archive')}</div>`;
    }
    function row(o) {
      const children = active().filter(c => c.parentId === o.id);
      const label = `<span class="method-symbol">${icon(symbols.get(o.id) ?? 'wallet')}</span><strong>${escape(o.name)}</strong>`;
      const head = children.length ? `<details data-method="${o.id}" ${expandedMethods.has(o.id) ? 'open' : ''}>
        <summary class="method-name">${label}<span class="method-count">${children.length}</span>${icon('next')}</summary>
        <div class="submethods">${children.map(c => `<div><span>${escape(c.name)}</span>${actions(c)}</div>`).join('')}</div>
      </details>` : `<div class="method-name">${label}</div>`;
      return `<section class="method">${head}${actions(o)}</section>`;
    }
    const archived = options.filter(o => o.archived);
    page.innerHTML = `<div class="narrow methods"><div class="between"><h1>Payment methods</h1>
      <button id="new-method" title="Add payment method" aria-label="Add payment method">${icon('plus')}</button></div>
      ${active().filter(o => !o.parentId).map(row).join('')}
      ${archived.length ? `<details class="archived-methods"><summary>${icon('archive')} Archived (${archived.length}) ${icon('next')}</summary>
        ${archived.map(o => `<p>${escape(o.parentId ? name(o.parentId) + ' / ' : '')}${escape(o.name)}</p>`).join('')}</details>` : ''}</div>`;
    for (const group of page.querySelectorAll('[data-method]')) {
      group.ontoggle = () => {
        if (group.open) expandedMethods.add(group.dataset.method);
        else expandedMethods.delete(group.dataset.method);
      };
    }
    page.querySelector('.narrow').onclick = event => {
      const button = event.target.closest('button');
      if (!button) return;
      const { child, rename, archive } = button.dataset;
      if (archive) return edit('Archive ' + name(archive) + '?',
        '<p>This hides the option and any sub-methods on new expenses. Previous expenses keep their payment details.</p>',
        'Archive', async () => {
          await write('/payment-options/' + archive + '/archive', {});
          return { message: 'Payment option archived.' };
        }, true);
      edit(rename ? 'Rename payment option' : child ? 'Add under ' + name(child) : 'Add payment method',
        `<label>Name<input name="name" required maxlength="80" value="${rename ? escape(name(rename)) : ''}"></label>`,
        'Save', async values => {
          if (rename) await write('/payment-options/' + rename, values, 'PATCH');
          else await write('/payment-options', { ...values, parentId: child });
          if (child) expandedMethods.add(child);
          return { message: 'Payment option saved.' };
        });
    };
  }
  load();
}
