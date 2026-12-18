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
const views = ['overview', 'expenses', 'budget', 'payments', 'agent'];

const paths = {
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
      <div class="legend">${categories.map(({category, totalPaise}, i) => `
        <button class="group category" data-index="${i}">
          <span class="swatch" style="background:${categoryColors[category]}"></span>
          <span>${escape(category)}</span><span dir="ltr">${escape(percent(totalPaise, total))}</span>
          <strong dir="ltr">${money(totalPaise)}</strong>
        </button>`).join('')}
      </div>
    </div>`;
  const arcs = chart.querySelectorAll('circle');
  function highlight(index) {
    const item = index == null && useBudget
      ? { category: 'Remaining', totalPaise: remaining }
      : categories[index ?? 0];
    el('share').textContent = percent(item.totalPaise, total);
    el('share-name').textContent = item.category;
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
      chart.querySelectorAll('.category').forEach((row, j) => {
        const item = categories[j];
        const excluded = !useBudget && item.category === 'Remaining';
        row.classList.toggle('excluded', excluded);
        if (!excluded) row.querySelector('span[dir]').textContent = percent(item.totalPaise, total);
      });
      highlight(null);
    };
  });
  const hover = matchMedia('(hover: hover) and (pointer: fine)');
  for (const target of chart.querySelectorAll('[data-index]')) {
    const index = Number(target.dataset.index);
    target.onpointerenter = event => {
      if (hover.matches && event.pointerType !== 'touch') highlight(index);
    };
    target.onpointerleave = () => highlight(null);
    target.onfocus = () => highlight(index);
    target.onblur = () => highlight(null);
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
  let context, view, month, generation = 0, options = [], filters = current();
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
    context = await api('/context');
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
      page.innerHTML = '<p role="status">Loading ledger...</p>';
    }
    el('nav').hidden = el('tools').hidden = false;
    el('add').disabled = !context;
    page.hidden = view === 'agent';
    el('dashboard').hidden = !page.hidden;
    markView();
    if (view === 'agent') void loadAgent();
    try {
      const [ctx, catalog] = await Promise.all([api('/context'), api('/payment-options?includeArchived=true')]);
      if (id !== generation) return;
      context = ctx;
      options = catalog.options;
      el('add').disabled = false;
      if (view === 'agent') return;
      if (view === 'payments') return payments();
      if (view === 'budget') {
        const budget = await api('/budget' + (month ? '?month=' + month : ''));
        if (id === generation) budgetPage(budget);
        return;
      }
      const home = view === 'overview';
      const query = home ? monthQuery(month, today()) : filters;
      const [summary, list, budget] = await Promise.all([
        api('/expenses/summary', query), api('/expenses/query', { ...query, limit: home ? 5 : 25 }),
        home && api('/budget' + (month ? '?month=' + month : '')),
      ]);
      if (id !== generation) return;
      if (home) overview(summary, list, budget);
      else historyPage(summary, list, id);
    } catch (error) {
      if (id !== generation) return;
      if (view === 'agent') return notice(error.message);
      page.innerHTML = `<p role="alert">${escape(error.message)}</p><button id="retry">Retry</button>`;
      el('retry').onclick = () => load();
    }
  }

  function budgetBar(b) {
    if (b.limitPaise === null) return '<p>No budget set for this month.</p>';
    const over = b.remainingPaise < 0;
    return `<div class="between"><span>Budget of ${money(b.limitPaise)}</span>
      <strong class="${over ? 'danger' : ''}">${money(b.remainingPaise)} ${over ? 'over budget' : 'left'}</strong></div>
      ${b.limitPaise ? `<progress aria-label="Budget used" max="${b.limitPaise}" value="${b.spentPaise}"></progress>` : ''}`;
  }

  function rows(entries) {
    return entries.map(e => `<button class="entry" data-entry="${escape(e.id)}">
      <span class="purchase">${icon(e.category)}<span><strong>${escape(e.description)}</strong>
      <small>${escape(e.category)} · ${escape(name(e.paymentMethodId))}${e.paymentSubMethodId ? ' / ' + escape(name(e.paymentSubMethodId)) : ''}</small>
      <time>${date(e.date)}</time></span></span><strong dir="ltr">${money(e.amountPaise)}</strong></button>`).join('');
  }

  function overview(s, list, b) {
    const previousMonth = page.querySelector('.summary')?.dataset.month;
    const spendingSelected = page.querySelector('.chart-mode button:last-child[aria-pressed=true]');
    const focusedMonthButton = page.querySelector('.period button:focus')?.id;
    const showChart = s.totalPaise > 0 || b.limitPaise > 0;
    const openBudget = () => navigate('budget', current(), b.month);
    page.innerHTML = `<section class="summary" data-month="${b.month}">
      <div class="balance">
      <div class="period"><h1>${monthTitle(b.month)}</h1>
      <button id="prev" aria-label="Previous month" ${b.month === '0001-01' ? 'disabled' : ''}>${icon('prev')}</button>
      <button id="next" aria-label="Next month" ${b.month === today() ? 'disabled' : ''}>${icon('next')}</button></div>
      <strong class="amount" dir="ltr">${money(s.totalPaise)}</strong>
      <p>${s.count ? 'Spent across ' + s.count + (s.count === 1 ? ' expense' : ' expenses') : 'Total spent'}</p>
      <div class="budget-link">${b.limitPaise === null ? '<p>No budget set for this month.</p>' : `
        <div class="remaining ${b.remainingPaise < 0 ? 'danger' : ''}"><strong dir="ltr">${money(b.remainingPaise)}</strong>
        ${b.remainingPaise < 0 ? 'over budget' : 'left'}</div>
        ${b.limitPaise > 0 ? `<progress aria-label="Budget used" max="${b.limitPaise}" value="${b.spentPaise}"></progress>` : ''}
        <p>${b.limitPaise > 0 ? escape(percent(b.spentPaise, b.limitPaise)) + ' of ' + money(b.limitPaise) + ' used' : 'Budget of ' + money(b.limitPaise)}</p>`}
      <button class="text" id="budget-link">${b.limitPaise === null && b.month === today() ? 'Set monthly budget' : 'View budget'}</button></div>
      </div>
      ${showChart ? '<section id="categories"></section>' : '<div class="empty"><h2>No expenses this month</h2><p>Use Add expense to record a purchase.</p></div>'}
      </section>
      <div class="columns" ${s.count ? '' : 'hidden'}><section>
      <div class="between section-head"><h2>Recent expenses</h2><button class="text" id="all">View all</button></div>
      ${rows(list.expenses) || '<p>No purchases to show.</p>'}
      </section><aside>
      <div class="between section-head"><h2>Payment methods</h2></div>
      <div id="groups"></div></aside></div>`;
    if (showChart) categoryChart(s, b.limitPaise, category => {
      navigate('expenses', { ...monthQuery(b.month, today()), category });
    }, openBudget);
    if (spendingSelected) page.querySelector('.chart-mode button:last-child')?.click();
    if (previousMonth && previousMonth !== b.month) {
      page.querySelector('.wheel')?.classList.add('month-change');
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
      const groups = [];
      for (const item of [...s.byPaymentMethod].sort((a,b) => b.totalPaise - a.totalPaise)) {
        groups.push(item);
        groups.push(...s.byPaymentSubMethod.filter(x => x.paymentMethodId === item.paymentMethodId));
      }
      el('groups').innerHTML = groups.map((item, i) => `
        <button class="group ${item.paymentSubMethodId ? 'child' : ''}" data-group="${i}">
        <span class="between"><span>${escape(item.name ?? item.category)}</span><strong>${money(item.totalPaise)}</strong></span>
        <progress aria-hidden="true" max="${groups[0].totalPaise}" value="${item.totalPaise}"></progress></button>`).join('')
        || '<p>Your first expense will appear here.</p>';
      el('groups').onclick = event => {
        const item = groups[event.target.closest('button')?.dataset.group];
        if (item) navigate('expenses', { ...monthQuery(b.month, today()), category: item.category,
          paymentMethodId: item.paymentMethodId, paymentSubMethodId: item.paymentSubMethodId });
      };
    }
    paymentsBreakdown();
  }

  function historyPage(s, list, id) {
    const r = filters.range;
    const periods = { today: 'Today', this_week: 'This week', this_month: 'This month', last_n_days: 'Last N days', custom: 'Custom dates' };
    page.innerHTML = `<h1>Expenses</h1><form id="filters">
      <label>Period<select name="period">${Object.entries(periods).map(([k,v]) => option(k,v,r.period)).join('')}</select></label>
      <label>Category<select name="category"><option value="">All categories</option>${context.categories.map(c => option(c,c,filters.category)).join('')}</select></label>
      <label>Payment<select name="payment"><option value="">All payments</option>${option('none','Unspecified',filters.paymentMethodId === null ? 'none' : '')}
      ${options.map(o => option(o.id, (o.parentId ? name(o.parentId) + ' / ' : '') + o.name + (o.archived ? ' (archived)' : ''),filters.paymentSubMethodId ?? filters.paymentMethodId)).join('')}</select></label>
      <label>Description<input type="search" maxlength="500" name="search" placeholder="Search expenses" value="${escape(filters.descriptionContains ?? '')}"></label>
      <label>Days<input type="number" min="1" max="3660" name="days" required value="${r.days ?? 7}"></label>
      <label>From<input type="date" name="from" required value="${s.from}"></label>
      <label>Through<input type="date" name="through" required value="${s.through}"></label>
      <button>Apply</button><button type="button" class="quiet" id="clear">Clear</button></form>
      <div class="between section-head"><h2>${s.count} ${s.count === 1 ? 'expense' : 'expenses'}</h2><strong>${money(s.totalPaise)}</strong></div>
      <p>${date(s.from)} to ${date(s.through)}</p>
      <div id="entries">${rows(list.expenses) || '<p>No matches. Try another period or clear the filters.</p>'}</div>
      <button id="more" class="quiet" ${list.nextOffset === null ? 'hidden' : ''}>Load more</button>`;
    const form = el('filters');
    const fields = form.elements;
    fields.period.onchange = () => {
      for (const key of ['days','from','through']) {
        fields[key].parentElement.hidden = fields[key].disabled = fields.period.value !== (key === 'days' ? 'last_n_days' : 'custom');
      }
    };
    fields.period.onchange();
    el('clear').onclick = () => navigate('expenses');
    form.onsubmit = event => {
      event.preventDefault();
      const { payment, search, category, days, ...range } = Object.fromEntries(new FormData(form));
      if (days) range.days = Number(days);
      if (range.from > range.through) return notice('Choose an end date on or after the start date.');
      const chosen = options.find(o => o.id === payment);
      filters = { range, category: category || undefined, descriptionContains: search.trim() || undefined,
        paymentMethodId: payment === 'none' ? null : chosen?.parentId ?? chosen?.id,
        paymentSubMethodId: chosen?.parentId ? payment : undefined };
      notice('');
      load();
    };
    const more = el('more');
    more.onclick = run(async () => {
      more.disabled = true;
      try {
        list = await api('/expenses/query', { ...filters, offset: list.nextOffset });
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
        await load();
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
    if (Object.keys(e).some(key => latest.expense[key] !== e[key])) {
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
      <label>Payment method<select name="method" required><option value="">How did you pay?</option>
      ${methods.map(o => option(o.id,o.name + (o.archived ? ' (archived)' : ''),e?.paymentMethodId)).join('')}
      ${option('skip','Skip payment method',e?.paymentMethodId === null ? 'skip' : '')}</select></label>
      <label>Sub-method<select name="sub"></select></label>
      ${e ? '<button type="button" id="delete" class="text danger">Delete expense</button>' : ''}`,
    e ? 'Save changes' : 'Save expense', async values => {
      const data = { amountPaise: paise(values.amount), description: values.description.trim(),
        date: values.date, category: values.category, paymentMethodId: values.method === 'skip' ? null : values.method,
        paymentSubMethodId: values.sub || null };
      if (!data.amountPaise) throw new Error('Enter an amount above zero.');
      if (!data.description) throw new Error('Enter a description.');
      let result;
      if (e) {
        const changes = Object.fromEntries(Object.entries(data).filter(([k,v]) => v !== e[k]));
        if (!Object.keys(changes).length) throw new Error('Change a field before saving.');
        await checkExpense(e);
        result = await api('/expenses/' + e.id, { changes }, 'PATCH');
      } else {
        const payload = JSON.stringify(data);
        if (pending && pending.payload !== payload) throw new Error('Check history before submitting different details.');
        pending ??= { payload, requestKey: crypto.randomUUID() };
        try {
          result = await api('/expenses', { ...data, requestKey: pending.requestKey });
        } catch (error) {
          if (error.status === 400 || error.code?.startsWith('invalid_payment')) pending = undefined;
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
          await api('/expenses/' + e.id + '/delete', { confirmed: true });
          return { message: 'Expense deleted.' };
        }, true);
    });
  }

  document.addEventListener('click', run(async event => {
    const id = event.target.closest('[data-entry]')?.dataset.entry;
    if (id) expenseForm((await api('/expenses/' + id)).expense);
  }));

  function budgetPage(b) {
    page.innerHTML = `<div class="narrow"><h1>Budget</h1>
      <label>Month<input id="month" type="month" value="${b.month}" max="${today()}"></label>
      <section class="statement"><h2>${monthTitle(b.month)}</h2>
      <strong class="amount">${money(b.spentPaise)}</strong><p>Spent this month</p>
      ${budgetBar(b)}${b.effectiveMonth ? `<p>Limit since ${monthTitle(b.effectiveMonth)}</p>` : ''}</section>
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
          await api('/budget', { amountPaise: paise(values.amount) }, 'PUT');
          return { message: 'Budget saved.' };
        });
    };
  }

  function payments() {
    const row = o => `<div class="between method ${o.parentId ? 'child' : ''}"><strong>${escape(o.name)}</strong>
      <div>${o.parentId ? '' : `<button class="text" data-child="${o.id}">Add sub-method</button>`}
      <button class="text" data-rename="${o.id}">Rename</button>
      <button class="text" data-archive="${o.id}">Archive</button></div></div>`;
    const archived = options.filter(o => o.archived);
    page.innerHTML = `<div class="narrow"><h1>Payment methods</h1><button id="new-method">Add method</button>
      ${active().filter(o => !o.parentId).map(o => row(o) + active().filter(c => c.parentId === o.id).map(row).join('')).join('')}
      ${archived.length ? '<h2>Archived</h2>' + archived.map(o =>
        `<p>${escape(o.parentId ? name(o.parentId) + ' / ' : '')}${escape(o.name)}</p>`).join('') : ''}</div>`;
    page.querySelector('.narrow').onclick = event => {
      const button = event.target.closest('button');
      if (!button) return;
      const { child, rename, archive } = button.dataset;
      if (archive) return edit('Archive ' + name(archive) + '?',
        '<p>This hides the option and any sub-methods on new expenses. Previous expenses keep their payment details.</p>',
        'Archive', async () => {
          await api('/payment-options/' + archive + '/archive', {});
          return { message: 'Payment option archived.' };
        }, true);
      edit(rename ? 'Rename payment option' : child ? 'Add under ' + name(child) : 'Add payment method',
        `<label>Name<input name="name" required maxlength="80" value="${rename ? escape(name(rename)) : ''}"></label>`,
        'Save', async values => {
          if (rename) await api('/payment-options/' + rename, values, 'PATCH');
          else await api('/payment-options', { ...values, parentId: child });
          return { message: 'Payment option saved.' };
        });
    };
  }
  load();
}
