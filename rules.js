// Safety-critical logic. Read "Insulin rules" in AGENTS.md before editing.
export const FASTING_LIMIT = 95;
export const NIGHT_STEP = 2;
export const NIGHT_MAX = 16;
export const LOW_SUGAR = 70;
export const SENSOR_DAYS = 15;

export function dateKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Calendar-day math in UTC, so daylight saving changes cannot shift a day.
export function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
}

const isHigh = (reading) => Boolean(reading) && reading.value > FASTING_LIMIT;

// status: 'none' | 'suggest' | 'limit'
export function checkNightDose(state, today) {
  const none = { status: 'none' };
  const from = state.settings.nightDose;
  if (!from) return none;
  if (state.doses[today]?.night) return none;
  if (state.dismissedOn === today) return none;

  const days = [addDays(today, -1), today];
  if (!days.every((d) => isHigh(state.fasting[d]))) return none;

  const last = state.nightChanges.at(-1);
  if (last && days[0] <= last.date) return none;

  const readings = days.map((date) => ({ date, value: state.fasting[date].value }));
  const to = from + NIGHT_STEP;
  if (to > NIGHT_MAX) return { status: 'limit', from, readings };
  return { status: 'suggest', from, to, readings, recentLow: hasRecentLow(state, today) };
}

export function hasRecentLow(state, today) {
  const days = [addDays(today, -1), today];
  const values = days.map((d) => state.fasting[d]?.value);
  for (const m of state.meals) if (days.includes(m.date)) values.push(m.before, m.after);
  return values.some((v) => typeof v === 'number' && v < LOW_SUGAR);
}

// Call only after she confirms. `shown` is the suggestion she saw.
export function confirmNightIncrease(state, today, shown) {
  const now = checkNightDose(state, today);
  if (now.status !== 'suggest' || now.from !== shown.from || now.to !== shown.to) {
    throw new Error('This suggestion no longer applies.');
  }
  return {
    ...state,
    settings: { ...state.settings, nightDose: now.to },
    nightChanges: [...state.nightChanges,
      { date: today, from: now.from, to: now.to, source: 'suggestion', readings: now.readings }],
  };
}

// Doses she types in Settings herself.
export function setDosesByHand(state, today, { morningDose, nightDose }) {
  if (nightDose !== null && nightDose > NIGHT_MAX) {
    throw new Error(`The night dose cannot be above ${NIGHT_MAX} units.`);
  }
  const from = state.settings.nightDose;
  const changed = from !== null && from !== nightDose;
  return {
    ...state,
    settings: { ...state.settings, morningDose, nightDose },
    nightChanges: changed
      ? [...state.nightChanges, { date: today, from, to: nightDose, source: 'manual' }]
      : state.nightChanges,
  };
}

// True when a reading behind the latest accepted increase was corrected or removed.
export function increaseNeedsReview(state) {
  const last = state.nightChanges.at(-1);
  if (last?.source !== 'suggestion') return false;
  return !last.readings.every((r) => isHigh(state.fasting[r.date]));
}

export function sensorStatus(changedOn, today) {
  if (!changedOn) return { status: 'unset' };
  const due = addDays(changedOn, SENSOR_DAYS);
  const left = daysBetween(today, due);
  const status = left < 0 ? 'overdue' : left === 0 ? 'due' : left === 1 ? 'soon' : 'ok';
  return { status, due, left };
}
