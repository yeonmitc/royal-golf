const ANCHOR_SUNDAY_UTC = Date.UTC(2026, 10, 29);
const MS_PER_DAY = 86_400_000;

const SHIFT_CONFIG = {
  'FT-M': { start: '06:00', hours: 9, rate: 650 },
  'FT-E': { start: '08:00', hours: 9, rate: 650 },
  M: { start: '06:00', hours: 6, rate: 500 },
  E: { start: '11:00', hours: 6, rate: 500 },
};

// Sunday through Saturday. The third selected employee opens both weekend days.
const WEEKEND_NEW_SCHEDULE = [
  [{ idx: 2, type: 'FT-M' }, { idx: 0, type: 'E' }],
  [{ idx: 1, type: 'FT-M' }, { idx: 0, type: 'FT-E' }],
  [{ idx: 1, type: 'M' }, { idx: 0, type: 'E' }],
  [{ idx: 0, type: 'M' }, { idx: 1, type: 'E' }],
  [{ idx: 0, type: 'M' }, { idx: 1, type: 'E' }],
  [{ idx: 0, type: 'FT-M' }, { idx: 1, type: 'E' }],
  [{ idx: 2, type: 'FT-M' }, { idx: 1, type: 'FT-E' }],
];

export function getWeekendNewShiftsForDate(date, staff) {
  const dayOfWeek = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())).getUTCDay();
  return WEEKEND_NEW_SCHEDULE[dayOfWeek].map(({ idx, type }) => ({
    employee: staff[idx],
    type,
    ...SHIFT_CONFIG[type],
  }));
}

// Janice works Sunday-Tuesday and Thursday-Saturday; New works Sunday-Wednesday.
// Alternating time bands keep Janice's blocks consistent across week boundaries.
const WEEK_1 = [
  [{ idx: 2, type: 'FT-M' }, { idx: 0, type: 'FT-E' }],
  [{ idx: 2, type: 'FT-M' }, { idx: 0, type: 'FT-E' }],
  [{ idx: 2, type: 'M' }, { idx: 0, type: 'E' }],
  [{ idx: 2, type: 'M' }, { idx: 1, type: 'E' }],
  [{ idx: 0, type: 'M' }, { idx: 1, type: 'E' }],
  [{ idx: 0, type: 'M' }, { idx: 1, type: 'FT-E' }],
  [{ idx: 0, type: 'M' }, { idx: 1, type: 'FT-E' }],
];

const WEEK_2 = [
  [{ idx: 0, type: 'FT-M' }, { idx: 2, type: 'FT-E' }],
  [{ idx: 0, type: 'FT-M' }, { idx: 2, type: 'FT-E' }],
  [{ idx: 0, type: 'M' }, { idx: 2, type: 'E' }],
  [{ idx: 1, type: 'M' }, { idx: 2, type: 'E' }],
  [{ idx: 1, type: 'M' }, { idx: 0, type: 'E' }],
  [{ idx: 1, type: 'FT-M' }, { idx: 0, type: 'E' }],
  [{ idx: 1, type: 'FT-M' }, { idx: 0, type: 'E' }],
];

const FOUR_WEEK_CYCLE = [WEEK_1, WEEK_2, WEEK_1, WEEK_2];

export function getThreeStaffShiftsForDate(date, staff) {
  const targetUtc = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.floor((targetUtc - ANCHOR_SUNDAY_UTC) / MS_PER_DAY);
  const cycleDay = ((diffDays % 28) + 28) % 28;
  const dayOfWeek = new Date(targetUtc).getUTCDay();
  const schedule = FOUR_WEEK_CYCLE[Math.floor(cycleDay / 7)];
  return schedule[dayOfWeek].map(({ idx, type }) => ({
    employee: staff[idx],
    type,
    ...SHIFT_CONFIG[type],
  }));
}

export function getThreeStaffDailyRate(hours) {
  if (!Number.isFinite(hours) || hours <= 0) return null;
  if (hours < 8) return 500;
  return hours < 10 ? 650 : 750;
}
