import { NIGHT_MAX } from './rules.js';

const KEY = 'glucose-log';
export const MEAL_TYPES = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];

export const emptyState = () => ({
  version: 1,
  settings: { morningDose: null, nightDose: null },
  nightChanges: [],
  fasting: {},
  meals: [],
  doses: {},
  sensor: { changedOn: null },
  dismissedOn: null,
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const isTime = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isUnits = (v, max = 100) => Number.isInteger(v) && v >= 1 && v <= max;
const isSugar = (v) => Number.isInteger(v) && v >= 20 && v <= 600;
const orNull = (v, ok) => v === null || ok(v);

export function isValidState(s) {
  return isObject(s) && s.version === 1
    && isObject(s.settings)
    && orNull(s.settings.morningDose, (v) => isUnits(v))
    && orNull(s.settings.nightDose, (v) => isUnits(v, NIGHT_MAX))
    && Array.isArray(s.nightChanges) && s.nightChanges.every((c) => isObject(c)
      && isDate(c.date) && isUnits(c.from, NIGHT_MAX)
      && orNull(c.to, (v) => isUnits(v, NIGHT_MAX))
      && (c.source === 'manual' || (c.source === 'suggestion' && Array.isArray(c.readings)
        && c.readings.every((r) => isObject(r) && isDate(r.date) && isSugar(r.value)))))
    && isObject(s.fasting) && Object.entries(s.fasting).every(([d, r]) =>
      isDate(d) && isObject(r) && isSugar(r.value) && isTime(r.time))
    && Array.isArray(s.meals) && s.meals.every((m) => isObject(m)
      && typeof m.id === 'string' && isDate(m.date) && MEAL_TYPES.includes(m.type)
      && isTime(m.time) && typeof m.food === 'string'
      && orNull(m.before, isSugar) && orNull(m.after, isSugar))
    && isObject(s.doses) && Object.entries(s.doses).every(([d, day]) =>
      isDate(d) && isObject(day) && Object.entries(day).every(([slot, x]) =>
        ['morning', 'night'].includes(slot) && isObject(x) && isUnits(x.units) && isTime(x.time)))
    && isObject(s.sensor) && orNull(s.sensor.changedOn, isDate)
    && orNull(s.dismissedOn, isDate);
}

// Throws if saved data is unreadable, so the app never overwrites it silently.
export function load() {
  const raw = localStorage.getItem(KEY);
  if (raw === null) return emptyState();
  const state = JSON.parse(raw);
  if (!isValidState(state)) throw new Error('Saved data is not readable.');
  return state;
}

export const rawData = () => localStorage.getItem(KEY) ?? '';
export const save = (state) => localStorage.setItem(KEY, JSON.stringify(state));
export const isOurKey = (key) => key === KEY || key === null;
