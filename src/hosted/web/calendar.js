import { dateRange } from './dates.js';

const periods = {
  today: 'Today', this_week: 'This week', this_month: 'This month',
  last_n_days: 'Last N days', custom: 'Custom dates', all: 'All dates (tag required)',
};
const format = (day, options) => new Date(day).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
const fullDate = day => format(day, { day: 'numeric', month: 'short', year: 'numeric' });
const iso = d => d.toISOString().slice(0, 10);
const first = day => day.slice(0, 7) + '-01';
const weekday = day => (new Date(day).getUTCDay() + 6) % 7;

export function periodLabel(range) {
  if (range.period === 'last_n_days') return range.days === 1 ? 'Last day' : 'Last ' + range.days + ' days';
  if (range.period !== 'custom') return periods[range.period];
  const { from, through } = range;
  if (from === through) return fullDate(from);
  const start = from.slice(0, 4) === through.slice(0, 4)
    ? format(from, { day: 'numeric', month: 'short' }) : fullDate(from);
  return start + ' to ' + fullDate(through);
}

export function openCalendar(dialog, initial, today, icon, apply) {
  dialog.innerHTML = `<form class="calendar">
    <h2 id="editor-title">Expense dates</h2>
    <div class="preset"><select aria-label="Period" name="period">
      ${Object.entries(periods).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}
    </select><input aria-label="Days" type="number" name="days" required min="1" max="3660"></div>
    <div class="period">
      <button type="button" aria-label="Previous month">${icon('prev')}</button>
      <strong aria-live="polite"></strong>
      <button type="button" aria-label="Next month">${icon('next')}</button>
    </div>
    <div class="weekdays" aria-hidden="true">${[...'MTWTFSS'].map(d => `<span>${d}</span>`).join('')}</div>
    <div class="days" role="group" aria-label="Choose expense dates"></div>
    <div class="selection" aria-live="polite"></div>
    <div class="dialog-actions"><button class="quiet" type="button">Cancel</button><button>Apply dates</button></div>
  </form>`;
  const form = dialog.querySelector('form');
  const { period, days } = form.elements;
  const grid = form.querySelector('.days');
  const [prev, next] = form.querySelectorAll('.period button');
  const status = form.querySelector('.selection');
  period.value = initial.period;
  days.value = initial.days ?? 7;
  let range = initial;
  let bounds = dateRange(range, today);
  let cursor = bounds?.through ?? today;
  let anchor = null;

  function highlight(end) {
    const [from, through] = anchor && end ? [anchor, end].sort() : [bounds?.from, bounds?.through];
    for (const button of grid.children) {
      const day = button.value;
      button.classList.toggle('in-range', day >= from && day <= through && from !== through);
      button.classList.toggle('start', day === from);
      button.classList.toggle('end', day === through);
      button.setAttribute('aria-pressed', day >= bounds?.from && day <= bounds?.through);
    }
  }

  function render() {
    const month = first(cursor);
    form.querySelector('.period strong').textContent = format(month, { month: 'long', year: 'numeric' });
    prev.disabled = month === '0001-01-01';
    next.disabled = month === '9999-12-01';
    days.hidden = days.disabled = period.value !== 'last_n_days';
    status.textContent = anchor ? fullDate(anchor) + ' · Pick another date or apply'
      : bounds ? periodLabel({ period: 'custom', ...bounds }) : periods.all;
    if (grid.dataset.month !== month) {
      grid.dataset.month = month;
      buildMonth(month);
    }
    for (const button of grid.children) button.tabIndex = button.value === cursor ? 0 : -1;
    highlight();
  }

  function buildMonth(month) {
    const d = new Date(month);
    const monthIndex = d.getUTCMonth();
    const buttons = [];
    while (d.getUTCMonth() === monthIndex) {
      const n = d.getUTCDate();
      const day = iso(d);
      buttons.push(`<button type="button" value="${day}" aria-label="${fullDate(day)}"
        ${day === today ? 'aria-current="date"' : ''}><span>${n}</span></button>`);
      d.setUTCDate(n + 1);
    }
    grid.innerHTML = buttons.join('');
    grid.firstElementChild.style.gridColumnStart = weekday(month) + 1;
  }

  function move(months, offset, focus) {
    const d = new Date(cursor);
    if (months) {
      const day = d.getUTCDate();
      d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
      d.setUTCDate(Math.min(day, d.getUTCDate()));
    } else d.setUTCDate(d.getUTCDate() + offset);
    if (d.getUTCFullYear() < 1 || d.getUTCFullYear() > 9999) return;
    cursor = iso(d);
    render();
    if (focus) grid.querySelector('[tabindex="0"]').focus();
  }
  prev.onclick = () => move(-1, 0, false);
  next.onclick = () => move(1, 0, false);
  grid.onkeydown = event => {
    const start = weekday(cursor);
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -start, End: 6 - start };
    const months = event.key === 'PageUp' ? -1 : event.key === 'PageDown' ? 1 : 0;
    if (!months && !Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    move(months, offsets[event.key], true);
  };
  grid.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    cursor = button.value;
    const [from, through] = [anchor ?? cursor, cursor].sort();
    anchor = anchor ? null : cursor;
    period.value = 'custom';
    range = { period: 'custom', from, through };
    bounds = { from, through };
    render();
    if (!event.detail) grid.querySelector('[tabindex="0"]').focus();
  };
  grid.onpointerover = event => {
    if (anchor && event.pointerType === 'mouse' && matchMedia('(hover: hover) and (pointer: fine)').matches) {
      highlight(event.target.closest('button')?.value);
    }
  };
  grid.onpointerleave = () => highlight();
  period.onchange = days.oninput = () => {
    anchor = null;
    const last = period.value === 'last_n_days';
    days.hidden = days.disabled = !last;
    if (last && !days.validity.valid) return;
    range = period.value === 'custom' ? { period: 'custom', from: today, through: today }
      : last ? { period: period.value, days: Number(days.value) } : { period: period.value };
    bounds = dateRange(range, today);
    cursor = bounds?.through ?? today;
    render();
  };
  form.querySelector('.quiet').onclick = () => dialog.close();
  form.onsubmit = event => {
    event.preventDefault();
    dialog.close();
    apply(range);
  };
  render();
  dialog.showModal();
}
