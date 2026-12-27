import {
  NIGHT_MAX, LOW_SUGAR, SENSOR_DAYS, dateKey, addDays, checkNightDose, confirmNightIncrease,
  setDosesByHand, increaseNeedsReview, sensorStatus,
} from './rules.js';
import { MEAL_TYPES, emptyState, isValidState, load, save, rawData, isOurKey } from './store.js';

const $ = (id) => document.getElementById(id);
const sheet = $('sheet');
let state = null;
let tab = 'today';
let today = dateKey();
let day = today;

// ---------- helpers ----------
// Text is always added as text nodes, never as HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
const button = (text, onclick, cls = '') => h('button', { type: 'button', class: cls, onclick }, text);
const field = (text, input) => h('label', {}, text, input);
const units = (n) => `${n} ${n === 1 ? 'unit' : 'units'}`;
const nowTime = () => new Date().toTimeString().slice(0, 5);
const showDate = (key, opts = { weekday: 'long', month: 'long', day: 'numeric' }) =>
  new Date(`${key}T12:00`).toLocaleDateString('en-US', opts);
const shortDate = (key) => showDate(key, { weekday: 'short', month: 'short', day: 'numeric' });
const showTime = (t) => new Date(`2000-01-01T${t}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3500);
}

// Saves first; the screen only changes if saving worked.
function commit(next) {
  try {
    save(next);
  } catch {
    throw new Error('Could not save. Your phone storage may be full.');
  }
  state = next;
  render();
}
function edit(change) {
  const next = structuredClone(state);
  change(next);
  commit(next);
}
function attempt(fn) {
  try { fn(); } catch (e) { toast(e.message); }
}

function numberInput(name, value, min, max) {
  return h('input', { name, type: 'number', inputmode: 'numeric', min, max, step: 1, value: value ?? '', autocomplete: 'off' });
}
function readNumber(form, name, label, min, max, required = false) {
  const input = form.elements[name];
  const text = input.value.trim();
  if (!text && !input.validity.badInput && !required) return null;
  const n = Number(text);
  if (!text || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}
const readSugar = (form, name, label, required) => readNumber(form, name, label, 20, 600, required);
function readTime(form) {
  if (!form.elements.time.value) throw new Error('Enter a time.');
  return form.elements.time.value.slice(0, 5);
}
function readPastDate(form) {
  const v = form.elements.date.value;
  if (!v || v > dateKey()) throw new Error('Choose today or an earlier date.');
  return v;
}

function openSheet({ title, body = [], action, onAction, extra = [], danger }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const form = h('form', { class: 'stack', novalidate: true, onsubmit: (e) => {
    e.preventDefault();
    try {
      onAction(form);
      sheet.close();
    } catch (err) { error.textContent = err.message; }
  } },
  h('h2', { id: 'sheet-title' }, title), body, error,
  h('div', { class: 'actions' },
    h('button', { type: 'submit', class: danger ? 'warn' : 'main' }, action),
    extra, button('Cancel', () => sheet.close())));
  sheet.replaceChildren(form);
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}

// ---------- today ----------
function fastingSheet() {
  const date = day;
  const r = state.fasting[date];
  openSheet({
    title: `Fasting sugar, ${shortDate(date)}`,
    body: [h('div', { class: 'two' },
      field('Sugar (mg/dL)', numberInput('value', r?.value, 20, 600)),
      field('Time', h('input', { name: 'time', type: 'time', value: r?.time ?? nowTime() })))],
    action: 'Save',
    onAction: (f) => {
      const reading = { value: readSugar(f, 'value', 'Sugar', true), time: readTime(f) };
      edit((s) => { s.fasting[date] = reading; });
    },
    extra: r ? [button('Delete reading', () => openSheet({
      title: 'Delete this fasting reading?', action: 'Delete', danger: true,
      onAction: () => edit((s) => { delete s.fasting[date]; }),
    }), 'warn')] : [],
  });
}

function guessMeal() {
  const hour = new Date().getHours();
  return hour < 11 ? 'Breakfast' : hour < 15 ? 'Lunch' : hour < 18 ? 'Snack' : 'Dinner';
}

function mealSheet(meal) {
  const date = day;
  openSheet({
    title: meal ? 'Edit meal' : 'Add meal',
    body: [
      h('div', { class: 'two' },
        field('Meal', h('select', { name: 'type' }, MEAL_TYPES.map((t) =>
          h('option', { selected: t === (meal?.type ?? guessMeal()) }, t)))),
        field('Time', h('input', { name: 'time', type: 'time', value: meal?.time ?? nowTime() }))),
      field('Food', h('textarea', { name: 'food', maxlength: 500, value: meal?.food ?? '', placeholder: 'What did you eat?' })),
      h('div', { class: 'two' },
        field('Sugar before', numberInput('before', meal?.before, 20, 600)),
        field('Sugar after', numberInput('after', meal?.after, 20, 600))),
      h('p', { class: 'soft small' }, 'Sugars are in mg/dL. You can add them later.'),
    ],
    action: 'Save',
    onAction: (f) => {
      const food = f.elements.food.value.trim();
      if (!food) throw new Error('Enter the food.');
      const saved = {
        id: meal?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        date, type: f.elements.type.value, time: readTime(f), food,
        before: readSugar(f, 'before', 'Sugar before'), after: readSugar(f, 'after', 'Sugar after'),
      };
      edit((s) => { s.meals = [...s.meals.filter((m) => m.id !== saved.id), saved]; });
    },
    extra: meal ? [button('Delete meal', () => openSheet({
      title: `Delete this ${meal.type.toLowerCase()}?`, body: [h('p', {}, meal.food)], action: 'Delete', danger: true,
      onAction: () => edit((s) => { s.meals = s.meals.filter((m) => m.id !== meal.id); }),
    }), 'warn')] : [],
  });
}

function toggleDose(slot) {
  const date = day;
  const taken = state.doses[date]?.[slot];
  if (!taken) {
    const planned = state.settings[`${slot}Dose`];
    if (date !== today) return doseSheet(slot); // Past days: ask for the real units and time.
    return attempt(() => edit((s) => {
      s.doses[date] = { ...s.doses[date], [slot]: { units: planned, time: nowTime() } };
    }));
  }
  openSheet({
    title: `Uncheck the ${slot} dose?`,
    body: [h('p', {}, `${units(taken.units)} logged at ${showTime(taken.time)}. Only uncheck it if you did not take it.`)],
    action: 'I did not take it', danger: true,
    onAction: () => edit((s) => { delete s.doses[date][slot]; }),
  });
}

function doseSheet(slot) {
  const date = day;
  const taken = state.doses[date]?.[slot];
  openSheet({
    title: `${slot === 'morning' ? 'Morning' : 'Night'} dose taken, ${shortDate(date)}`,
    body: [h('div', { class: 'two' },
      field('Units taken', numberInput('units', taken?.units ?? state.settings[`${slot}Dose`], 1, 100)),
      field('Time', h('input', { name: 'time', type: 'time', value: taken?.time ?? nowTime() }))),
    h('p', { class: 'soft small' }, 'This only corrects the log. It does not change your planned dose.')],
    action: 'Save',
    onAction: (f) => {
      const dose = { units: readNumber(f, 'units', 'Units', 1, 100, true), time: readTime(f) };
      edit((s) => { s.doses[date] = { ...s.doses[date], [slot]: dose }; });
    },
  });
}

function doseRow(slot) {
  const planned = state.settings[`${slot}Dose`];
  const taken = state.doses[day]?.[slot];
  const name = slot === 'morning' ? 'Morning' : 'Night';
  if (!planned && !taken) {
    return h('div', { class: 'row dose' }, h('div', { class: 'grow' }, h('b', {}, name),
      h('p', { class: 'soft small' }, 'No dose set')), button('Set dose', dosesSheet));
  }
  return h('div', { class: 'row dose' },
    h('div', { class: 'grow' }, h('b', {}, name),
      h('p', { class: 'big' }, taken || day === today ? units(taken?.units ?? planned) : 'Not logged'),
      h('p', { class: 'soft small' }, taken ? `Taken at ${showTime(taken.time)}` : 'Not checked')),
    taken && button('Edit', () => doseSheet(slot)),
    h('button', { type: 'button', class: 'check', role: 'checkbox', 'aria-checked': String(Boolean(taken)),
      'aria-label': `${name} dose taken`, onclick: () => toggleDose(slot) }, '✓'));
}

const lowText = `A reading was below ${LOW_SUGAR}. Contact your care team before increasing insulin.`;

function suggestionCard() {
  const x = checkNightDose(state, today);
  if (x.status === 'none') return null;
  const values = x.readings.map((r) => r.value).join(' and ');
  if (x.status === 'limit') {
    return h('section', { class: 'card notice stack' }, h('h2', {}, 'Contact your care team'),
      h('p', {}, `Your last 2 fasting readings were ${values}. The app cannot suggest more because the night dose would pass ${NIGHT_MAX} units.`));
  }
  return h('section', { class: 'card suggest stack' },
    h('h2', {}, 'Night dose suggestion'),
    h('p', {}, `Your last 2 fasting readings were ${values}, both above 95.`),
    h('p', { class: 'big' }, `${x.from} → ${units(x.to)}`),
    x.recentLow && h('p', { class: 'error' }, lowText),
    button('Review change', () => openSheet({
      title: `Change the night dose to ${units(x.to)}?`,
      body: [h('p', {}, `It is now ${units(x.from)}. The new dose starts tonight.`),
        x.recentLow && h('p', { class: 'error' }, lowText),
        h('p', { class: 'soft' }, 'Your morning dose stays the same.')].filter(Boolean),
      action: `Yes, change to ${units(x.to)}`,
      onAction: () => { commit(confirmNightIncrease(state, dateKey(), x)); toast(`Night dose is now ${units(x.to)}`); },
    }), 'main'),
    button('Not today', () => attempt(() => edit((s) => { s.dismissedOn = today; }))));
}

function notices() {
  const list = [];
  const values = [state.fasting[today]?.value,
    ...state.meals.filter((m) => m.date === today).flatMap((m) => [m.before, m.after])];
  if (values.some((v) => typeof v === 'number' && v < LOW_SUGAR)) {
    list.push(h('section', { class: 'card notice' }, h('h2', {}, `A reading today is below ${LOW_SUGAR}`),
      h('p', {}, 'Follow your care team\'s plan for low sugar.')));
  }
  if (increaseNeedsReview(state)) {
    list.push(h('section', { class: 'card notice stack' }, h('h2', {}, 'Check your night dose'),
      h('p', {}, 'A fasting reading behind your last increase was changed. Ask your care team if the dose is still right.'),
      button('Open doses', dosesSheet)));
  }
  const s = sensorStatus(state.sensor.changedOn, today);
  if (['soon', 'due', 'overdue'].includes(s.status)) {
    const title = { soon: 'Change your sensor tomorrow', due: 'Change your sensor today',
      overdue: `Sensor change is ${-s.left} ${s.left === -1 ? 'day' : 'days'} late` }[s.status];
    list.push(h('section', { class: 'card notice stack' }, h('h2', {}, title), button('I changed it', sensorSheet)));
  }
  return list;
}

function mealCard(m) {
  const sugar = (label, v) => h('span', {}, h('span', { class: 'soft small' }, label), h('b', {}, v ?? 'Add'));
  return h('button', { type: 'button', class: 'card plain', onclick: () => mealSheet(m) },
    h('span', { class: 'row' }, h('b', {}, m.type), h('span', { class: 'soft' }, showTime(m.time))),
    h('span', { class: 'grow' }, m.food),
    h('span', { class: 'sugars' }, sugar('Before', m.before), sugar('After', m.after)));
}

function go(n) { day = addDays(day, n); render(); }

function todayScreen() {
  const reading = state.fasting[day];
  const meals = state.meals.filter((m) => m.date === day).sort((a, b) => a.time.localeCompare(b.time));
  const isToday = day === today;
  return [
    h('header', { class: 'row days' },
      h('button', { type: 'button', class: 'round', 'aria-label': 'Previous day', onclick: () => go(-1) }, '‹'),
      h('div', { class: 'grow' }, h('h1', {}, isToday ? 'Today' : shortDate(day)),
        isToday ? h('p', { class: 'soft' }, showDate(day)) : button('Back to today', () => { day = today; render(); })),
      h('button', { type: 'button', class: 'round', 'aria-label': 'Next day', disabled: isToday, onclick: () => go(1) }, '›')),
    ...(isToday ? [...notices(), suggestionCard()] : []),
    h('section', { class: 'card row' },
      h('div', { class: 'grow' }, h('h2', {}, 'Fasting sugar'),
        reading ? h('p', { class: 'big' }, `${reading.value} `, h('span', { class: 'soft small' }, 'mg/dL'))
          : h('p', { class: 'soft' }, 'Before breakfast'),
        reading && h('p', { class: 'soft small' }, showTime(reading.time))),
      button(reading ? 'Edit' : 'Add', fastingSheet, reading ? '' : 'main')),
    h('section', { class: 'card stack' }, h('h2', {}, 'Insulin'), doseRow('morning'), doseRow('night')),
    h('section', { class: 'card' },
      h('div', { class: 'row' }, h('h2', {}, 'Meals'), button('Add meal', () => mealSheet(), 'main')),
      meals.length ? meals.map(mealCard) : h('p', { class: 'soft' }, 'No meals logged.')),
  ];
}

// ---------- history ----------
function historyScreen() {
  const days = [...new Set([...Object.keys(state.fasting), ...state.meals.map((m) => m.date),
    ...Object.keys(state.doses).filter((d) => Object.keys(state.doses[d]).length)])].sort().reverse();
  return [h('h1', {}, 'History'),
    !days.length && h('p', { class: 'card soft' }, 'Days you log will appear here.'),
    ...days.map((d) => {
      const meals = state.meals.filter((m) => m.date === d).sort((a, b) => a.time.localeCompare(b.time));
      const dose = (slot) => (state.doses[d]?.[slot] ? units(state.doses[d][slot].units) : 'not logged');
      return h('button', { type: 'button', class: 'card plain', onclick: () => { day = d; tab = 'today'; render(); scrollTo(0, 0); } },
        h('span', { class: 'row' }, h('b', {}, shortDate(d)), h('span', {}, `Fasting ${state.fasting[d]?.value ?? '–'}`)),
        h('span', { class: 'soft small' }, `Morning ${dose('morning')}, night ${dose('night')}`),
        meals.map((m) => h('span', { class: 'row small' }, h('span', { class: 'grow' }, `${m.type}: ${m.food}`),
          h('span', {}, `${m.before ?? '–'} → ${m.after ?? '–'}`))));
    }),
  ];
}

// ---------- settings ----------
function dosesSheet() {
  const { morningDose, nightDose } = state.settings;
  openSheet({
    title: 'Planned insulin doses',
    body: [h('p', { class: 'soft' }, 'Enter the doses your care team gave you.'),
      h('div', { class: 'two' },
        field('Morning units', numberInput('morning', morningDose, 1, 100)),
        field('Night units', numberInput('night', nightDose, 1, NIGHT_MAX))),
      h('p', { class: 'soft small' }, `The night dose cannot go above ${NIGHT_MAX}.`)],
    action: 'Save doses',
    onAction: (f) => commit(setDosesByHand(state, dateKey(), {
      morningDose: readNumber(f, 'morning', 'Morning units', 1, 100),
      nightDose: readNumber(f, 'night', 'Night units', 1, NIGHT_MAX),
    })),
  });
}

function sensorSheet() {
  openSheet({
    title: 'When did you change the sensor?',
    body: [field('Date', h('input', { name: 'date', type: 'date', max: today, value: today }))],
    action: 'Save',
    onAction: (f) => { const d = readPastDate(f); edit((s) => { s.sensor.changedOn = d; }); },
  });
}

// Uses the phone's share menu when available, otherwise downloads.
async function giveFile(name, type, text) {
  const file = new File([text], name, { type });
  if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function calendarFile(due) {
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const compact = due.replaceAll('-', '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Daily Log//EN', 'BEGIN:VEVENT',
    `UID:sensor-${compact}@daily-log`, `DTSTAMP:${stamp}`, `DTSTART:${compact}T090000`, 'DURATION:PT15M',
    'SUMMARY:Change sensor', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Change sensor',
    'TRIGGER:PT0S', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}

const backup = () => giveFile(`daily-log-backup-${dateKey()}.json`, 'application/json', JSON.stringify(state, null, 2));

async function restore(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let next;
  try { next = JSON.parse(await file.text()); } catch { next = null; }
  if (!isValidState(next)) return toast('That file is not a valid backup.');
  openSheet({
    title: 'Replace everything on this phone?',
    body: [h('p', {}, `The backup has ${Object.keys(next.fasting).length} fasting readings and ${next.meals.length} meals.`),
      h('p', {}, `Planned doses will be: morning ${next.settings.morningDose ?? 'not set'}, night ${next.settings.nightDose ?? 'not set'}.`),
      h('p', { class: 'error' }, 'What is on this phone now will be lost.')],
    action: 'Replace with backup', danger: true,
    onAction: () => { commit(next); toast('Backup restored'); },
  });
}
const restoreButton = () => h('label', { class: 'file' }, 'Restore a backup',
  h('input', { type: 'file', accept: '.json,application/json', onchange: restore }));

function settingsScreen() {
  const { morningDose, nightDose } = state.settings;
  const s = sensorStatus(state.sensor.changedOn, today);
  return [h('h1', {}, 'Settings'),
    h('section', { class: 'card stack' }, h('h2', {}, 'Planned insulin'),
      h('p', {}, `Morning: ${morningDose ? units(morningDose) : 'not set'}`),
      h('p', {}, `Night: ${nightDose ? units(nightDose) : 'not set'}`),
      button('Edit doses', dosesSheet),
      state.nightChanges.length > 0 && h('div', { class: 'soft small' }, h('b', {}, 'Night dose changes'),
        state.nightChanges.slice(-5).reverse().map((c) => h('p', {},
          `${shortDate(c.date)}: ${c.from} → ${c.to ?? 'not set'} (${c.source === 'suggestion' ? 'suggestion confirmed' : 'edited'})`)))),
    h('section', { class: 'card stack' }, h('h2', {}, 'Glucose sensor'),
      s.due ? h('p', {}, `Next change: ${showDate(s.due)}`)
        : h('p', { class: 'soft' }, `Enter the last change to get a reminder every ${SENSOR_DAYS} days.`),
      button(s.due ? 'I changed it' : 'Set last change', sensorSheet),
      s.due && s.left >= 0 && button('Add to phone calendar', () => giveFile('sensor-reminder.ics', 'text/calendar', calendarFile(s.due))),
      s.due && h('p', { class: 'soft small' }, 'The calendar alerts you at 9 AM even when this app is closed. Add it again after each change.')),
    h('section', { class: 'card stack' }, h('h2', {}, 'Your data'),
      h('p', {}, 'Everything stays on this phone. Clearing browser data deletes it, so save a backup often.'),
      button('Save a backup', backup), restoreButton(),
      h('p', { class: 'soft small' }, 'The backup is not locked with a password. Keep it somewhere private.')),
    h('p', { class: 'soft small card' }, 'This log does not replace your care team. Call them if you are unsure about a dose.'),
  ];
}

// ---------- start ----------
const screens = { today: ['Today', todayScreen], history: ['History', historyScreen], settings: ['Settings', settingsScreen] };

function render() {
  $('main').replaceChildren(...screens[tab][1]().filter(Boolean));
  $('nav').replaceChildren(...Object.entries(screens).map(([id, [name]]) =>
    h('button', { type: 'button', 'aria-current': id === tab && 'page', onclick: () => {
      tab = id;
      if (id === 'today') day = today;
      render();
      scrollTo(0, 0);
    } }, name)));
}

// Keeps "today" right if the app stays open past midnight.
function refreshDay() {
  const now = dateKey();
  if (now === today || !state || sheet.open) return;
  if (day === today) day = now;
  today = now;
  render();
}

function start() {
  try {
    state = load();
    render();
  } catch {
    state = null;
    $('nav').replaceChildren();
    $('main').replaceChildren(h('h1', {}, 'Your log could not be opened'),
      h('section', { class: 'card stack' },
        h('p', {}, 'Nothing was deleted. Save a copy of the data first, then restore a backup.'),
        button('Save a copy', () => giveFile(`daily-log-damaged-${dateKey()}.txt`, 'text/plain', rawData())),
        restoreButton(),
        button('Erase and start again', () => openSheet({
          title: 'Erase everything?', body: [h('p', {}, 'This cannot be undone.')], action: 'Erase', danger: true,
          onAction: () => commit(emptyState()),
        }), 'warn')));
  }
}

document.addEventListener('visibilitychange', refreshDay);
sheet.addEventListener('close', refreshDay);
setInterval(refreshDay, 30000);
// Another open tab changed the data.
addEventListener('storage', (e) => { if (isOurKey(e.key)) { if (sheet.open) sheet.close(); start(); } });
start();
navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js').catch(() => {});
