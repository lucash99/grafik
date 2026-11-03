/* Uruchomienie: node --test */
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');

function team(count, extra) {
  const people = [];
  for (let i = 0; i < count; i++) {
    people.push({ id: 'p' + i, name: 'Osoba ' + (i + 1), etat: 1, nights: 2, ...(extra || {}) });
  }
  return people;
}

function run(ym, month, settings, timeMs) {
  const s = settings || E.defaultSettings();
  const problem = E.buildProblem(s, ym, month);
  const result = E.solve(problem, { timeMs: timeMs || 1500, seed: 12345 });
  return { problem, result, report: E.report(problem, result.grid) };
}

test('święta 2026 zgadzają się z ustawą', () => {
  const list = E.holidays(2026);
  assert.equal(list.size, 14);
  assert.equal(list.get('4-5'), 'Wielkanoc');
  assert.equal(list.get('4-6'), 'Poniedziałek Wielkanocny');
  assert.equal(list.get('5-24'), 'Zielone Świątki');
  assert.equal(list.get('6-4'), 'Boże Ciało');
  assert.equal(list.get('12-24'), 'Wigilia');
  assert.equal(E.holidays(2024).has('12-24'), false);
});

test('norma odlicza święto w tygodniu i święto w sobotę', () => {
  const s = E.defaultSettings();
  const nov = E.monthNorm(E.calendar('2026-11', s), s);
  assert.equal(nov.normDays, 20);
  assert.equal(nov.minutes, 9100);
  const aug = E.monthNorm(E.calendar('2026-08', s), s);
  assert.equal(aug.saturdayFeasts, 1);
  assert.equal(aug.normDays, 20);
  const dec = E.monthNorm(E.calendar('2026-12', s), s);
  assert.equal(dec.normDays, 20);
});

test('tabela następstw: odpoczynek i zakazy', () => {
  const problem = E.buildProblem(E.defaultSettings(), '2026-11', E.emptyMonth());
  const after = (a, b) => problem.transitions[a * 6 + b];
  assert.equal(after(E.N, E.D), 1);
  assert.equal(after(E.N, E.R), 1);
  assert.equal(after(E.D, E.N), 0);
  assert.equal(after(E.R, E.N), 0);
  assert.equal(after(E.N, E.N), 0);
  assert.equal(after(E.D, E.D), 0);
  assert.equal(after(E.D, E.R), 0);

  const strict = { ...E.defaultSettings(), banNightAfterR: true };
  assert.equal(E.buildProblem(strict, '2026-11', E.emptyMonth()).transitions[E.R * 6 + E.N], 2);
  const ban = { ...E.defaultSettings(), banNightAfterD: true };
  assert.equal(E.buildProblem(ban, '2026-11', E.emptyMonth()).transitions[E.D * 6 + E.N], 2);
});

for (const [ym, size] of [['2026-11', 15], ['2026-12', 15], ['2027-02', 15], ['2026-11', 13], ['2026-11', 12], ['2026-11', 16], ['2026-11', 24]]) {
  test('generator bez błędów twardych: ' + ym + ', ' + size + ' osób', () => {
    const month = { ...E.emptyMonth(), people: team(size) };
    const { report } = run(ym, month);
    assert.deepEqual(report.errors, []);
    const counts = report.perPerson.map((x) => x.nights);
    assert.ok(Math.max(...counts) <= 3 || size < 10, 'nocki: ' + counts);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, 'nocki nierówne: ' + counts);
  });
}

test('prośby i zablokowane komórki zostają na miejscu', () => {
  const month = { ...E.emptyMonth(), people: team(14) };
  month.cells.p0 = { 4: { s: 'W', pin: true }, 5: { s: 'W', pin: true }, 6: { s: 'W', pin: true } };
  month.cells.p1 = { 10: { s: 'C', pin: true } };
  month.cells.p2 = { 12: { s: '', pin: true }, 13: { s: 'N', pin: true } };
  const { problem, result, report } = run('2026-11', month);
  const at = (p, day) => result.grid[p * problem.T + day - 1];
  assert.equal(at(0, 4), E.W);
  assert.equal(at(0, 6), E.W);
  assert.equal(at(1, 10), E.C);
  assert.equal(at(2, 12), E.EMPTY);
  assert.equal(at(2, 13), E.N);
  assert.deepEqual(report.errors, []);
});

test('za mało ludzi: brak obsady zostaje zgłoszony, a odpoczynek nie jest łamany', () => {
  const month = { ...E.emptyMonth(), people: team(7) };
  const { report } = run('2026-11', month, null, 800);
  assert.ok(report.errors.some((e) => e.kind === 'coverage'));
  assert.equal(report.errors.filter((e) => e.kind === 'rest').length, 0);
});

test('limit nocek: zespół za mały na obsadę nocy dostaje lukę, a nie 4 nocki', () => {
  const month = { ...E.emptyMonth(), people: team(8) };
  const { report } = run('2026-11', month, null, 800);
  assert.ok(Math.max(...report.perPerson.map((x) => x.nights)) <= 3);
  assert.ok(report.errors.some((e) => e.kind === 'coverage' && e.text.includes('noc')));
  assert.equal(report.errors.filter((e) => e.kind === 'nightCap').length, 0);
});

test('ręcznie wpisana czwarta nocka jest błędem', () => {
  const month = { ...E.emptyMonth(), people: team(1) };
  month.cells.p0 = {};
  for (const day of [2, 3, 4, 5]) month.cells.p0[day] = { s: 'N', pin: true };
  const report = E.report(E.buildProblem(E.defaultSettings(), '2026-11', month));
  assert.equal(report.errors.filter((e) => e.kind === 'nightCap').length, 1);
});

test('L4 liczy godziny zmiany z grafiku', () => {
  const month = { ...E.emptyMonth(), people: team(1) };
  month.cells.p0 = {
    2: { s: 'C', pin: true, base: 'D' },
    3: { s: 'C', pin: true, base: 'N' },
    4: { s: 'C', pin: true, base: 'R' },
    5: { s: 'C', pin: true, base: '' },
    6: { s: 'C', pin: true },
  };
  const stats = E.report(E.buildProblem(E.defaultSettings(), '2026-11', month)).perPerson[0];
  assert.equal(stats.credited, 720 + 720 + 455 + 0 + 455);
  assert.equal(stats.worked, 0);
});

test('L4 wpisane z góry bierze godziny R', () => {
  const month = { ...E.emptyMonth(), people: team(1) };
  month.cells.p0 = { 2: { s: 'C', pin: true }, 7: { s: 'C', pin: true } };
  const s = E.defaultSettings();
  assert.equal(E.report(E.buildProblem(s, '2026-11', month)).perPerson[0].credited, 455);
  s.shifts.R = { start: '07:00', end: '15:00' };
  assert.equal(E.report(E.buildProblem(s, '2026-11', month)).perPerson[0].credited, 480);
});

test('nocka ostatniego dnia liczy się w całości do starego miesiąca', () => {
  const nov = { ...E.emptyMonth(), people: team(1) };
  nov.cells.p0 = { 30: { s: 'N', pin: true } };
  const stats = E.report(E.buildProblem(E.defaultSettings(), '2026-11', nov)).perPerson[0];
  assert.equal(stats.total, 720);
  const dec = { ...E.emptyMonth(), people: team(1) };
  assert.equal(E.report(E.buildProblem(E.defaultSettings(), '2026-12', dec)).perPerson[0].total, 0);
});

test('tydzień ponad 40 godzin daje uwagę, a tygodnie są liczone od poniedziałku', () => {
  const month = { ...E.emptyMonth(), people: team(1) };
  month.cells.p0 = { 2: { s: 'D', pin: true }, 3: { s: 'D', pin: true }, 4: { s: 'D', pin: true }, 5: { s: 'R', pin: true } };
  const problem = E.buildProblem(E.defaultSettings(), '2026-11', month);
  assert.equal(E.report(problem).warnings.filter((w) => w.kind === 'week').length, 1);
  assert.deepEqual(E.weekRanges(problem.days)[0], [0, 0]);
  assert.deepEqual(E.weekRanges(problem.days)[1], [1, 7]);
  const off = { ...E.defaultSettings(), weeklyLimitMinutes: 0 };
  assert.equal(E.report(E.buildProblem(off, '2026-11', month)).warnings.filter((w) => w.kind === 'week').length, 0);
});

test('święto w sobotę można wyłączyć z obniżania normy', () => {
  const s = { ...E.defaultSettings(), saturdayFeastLowersNorm: false };
  assert.equal(E.monthNorm(E.calendar('2026-08', s), s).normDays, 21);
});

test('W i wpisane z góry C liczą się 7:35 tylko w dni robocze, chyba że ustawienie mówi inaczej', () => {
  const month = { ...E.emptyMonth(), people: team(1) };
  month.cells.p0 = { 2: { s: 'W', pin: true }, 7: { s: 'C', pin: true }, 11: { s: 'W', pin: true } };
  const base = E.defaultSettings();
  assert.equal(E.report(E.buildProblem(base, '2026-11', month)).perPerson[0].credited, 455);
  const all = { ...base, creditOnDaysOff: true };
  assert.equal(E.report(E.buildProblem(all, '2026-11', month)).perPerson[0].credited, 1365);
});

test('.ics: strefa, noc przechodząca na kolejny dzień, zawijanie linii', () => {
  const month = { ...E.emptyMonth(), people: [{ id: 'a', name: 'Żaneta Bąk-Kowalska, oddział', etat: 1, nights: 3 }] };
  month.cells.a = { 30: { s: 'N', pin: true }, 2: { s: 'R', pin: true }, 3: { s: 'C', pin: true } };
  const ics = E.buildIcs(E.buildProblem(E.defaultSettings(), '2026-11', month), 0, '20261103T120000Z');
  assert.match(ics, /DTSTART;TZID=Europe\/Warsaw:20261130T190000/);
  assert.match(ics, /DTEND;TZID=Europe\/Warsaw:20261201T070000/);
  assert.match(ics, /DTSTART;TZID=Europe\/Warsaw:20261102T072500/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261103/);
  assert.match(ics, /DTEND;VALUE=DATE:20261104/);
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
});
