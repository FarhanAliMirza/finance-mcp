const DAY_MS = 86_400_000;

export function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function localCalendar(timeZone, clock) {
  const formatter = new Intl.DateTimeFormat('en', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  return () => {
    const parts = Object.fromEntries(formatter.formatToParts(clock()).map(({ type, value }) => [type, value]));
    return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
  };
}

export function dateRange(range, today) {
  switch (range.period) {
    case 'today': return { from: today, through: today };
    case 'this_week': {
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
      return { from: addDays(today, -((weekday + 6) % 7)), through: today };
    }
    case 'this_month': return { from: `${today.slice(0, 7)}-01`, through: today };
    case 'last_n_days': return { from: addDays(today, 1 - range.days), through: today };
    case 'custom': return { from: range.from, through: range.through };
  }
}
