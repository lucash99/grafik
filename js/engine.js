/*
 * Grafik: kalendarz, reguły, walidacja, generator i eksport .ics.
 * Ten plik nie korzysta z DOM, więc działa w stronie, w Web Workerze i w Node (testy).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GrafikEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EMPTY = 0, D = 1, N = 2, R = 3, W = 4, C = 5;
  const SYMBOLS = ['', 'D', 'N', 'R', 'W', 'C'];
  const CODE = { '': EMPTY, D, N, R, W, C };

  const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
  const MONTHS_GEN = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
  const DOW = ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'sb'];

  function defaultSettings() {
    return {
      shifts: {
        D: { start: '07:00', end: '19:00' },
        N: { start: '19:00', end: '07:00' },
        R: { start: '07:25', end: '15:00' },
      },
      creditMinutes: 455,        // W i C: 7:35
      dailyNormMinutes: 455,     // jeden dzień normy: 7:35
      minRestHours: 11,
      weekday: { core: 8, dMin: 2, dMax: 4, nights: 1 },
      duty: { d: 1, nights: 1 },
      holidaysAsWeekend: true,
      banNightAfterD: false,     // N dzień po D jest dozwolone
      banNightAfterR: false,     // N dzień po R jest dozwolone
      creditOnDaysOff: false,    // W i C wpisane z góry nie dodają godzin w sobotę, niedzielę i święto
      saturdayFeastLowersNorm: true,
      weeklyLimitMinutes: 2400,  // 40:00 pracy na tydzień od poniedziałku do niedzieli, 0 wyłącza limit
      defaultNights: 2,          // cel na osobę
      maxNights: 3,              // twardy limit na osobę w miesiącu
      maxConsecutive: 5,
      toleranceMinutes: 180,
    };
  }

  /* ---------- Czas ---------- */

  function parseTime(text) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(text).trim());
    if (!m) throw new Error('Nieprawidłowa godzina: ' + text);
    return Number(m[1]) * 60 + Number(m[2]);
  }

  function fmtMinutes(total) {
    const sign = total < 0 ? '−' : '';
    const abs = Math.abs(Math.round(total));
    return sign + Math.floor(abs / 60) + ':' + String(abs % 60).padStart(2, '0');
  }

  function fmtClock(text) {
    const mins = parseTime(text);
    return Math.floor(mins / 60) + ':' + String(mins % 60).padStart(2, '0');
  }

  function shiftSpan(shift) {
    const start = parseTime(shift.start);
    let end = parseTime(shift.end);
    if (end <= start) end += 1440;
    return { start, end, minutes: end - start };
  }

  /* ---------- Kalendarz ---------- */

  function easter(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(year, month - 1, day));
  }

  function addDays(date, days) {
    return new Date(date.getTime() + days * 86400000);
  }

  function holidays(year) {
    const list = new Map();
    const put = (month, day, name) => list.set(month + '-' + day, name);
    const putDate = (date, name) => put(date.getUTCMonth() + 1, date.getUTCDate(), name);
    put(1, 1, 'Nowy Rok');
    put(1, 6, 'Trzech Króli');
    const sunday = easter(year);
    putDate(sunday, 'Wielkanoc');
    putDate(addDays(sunday, 1), 'Poniedziałek Wielkanocny');
    put(5, 1, 'Święto Pracy');
    put(5, 3, 'Święto Konstytucji 3 Maja');
    putDate(addDays(sunday, 49), 'Zielone Świątki');
    putDate(addDays(sunday, 60), 'Boże Ciało');
    put(8, 15, 'Wniebowzięcie NMP');
    put(11, 1, 'Wszystkich Świętych');
    put(11, 11, 'Święto Niepodległości');
    if (year >= 2025) put(12, 24, 'Wigilia');
    put(12, 25, 'Boże Narodzenie');
    put(12, 26, 'Drugi dzień Bożego Narodzenia');
    return list;
  }

  function parseYm(ym) {
    const m = /^(\d{4})-(\d{2})$/.exec(ym);
    if (!m) throw new Error('Nieprawidłowy miesiąc: ' + ym);
    return { year: Number(m[1]), month: Number(m[2]) };
  }

  function shiftYm(ym, delta) {
    const { year, month } = parseYm(ym);
    const index = year * 12 + (month - 1) + delta;
    return Math.floor(index / 12) + '-' + String((index % 12) + 1).padStart(2, '0');
  }

  function monthLabel(ym) {
    const { year, month } = parseYm(ym);
    return MONTHS[month - 1] + ' ' + year;
  }

  function monthLabelGen(ym) {
    const { year, month } = parseYm(ym);
    return MONTHS_GEN[month - 1] + ' ' + year;
  }

  function calendar(ym, settings, dayTypes) {
    const { year, month } = parseYm(ym);
    const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const feast = holidays(year);
    const overrides = dayTypes || {};
    const days = [];
    for (let day = 1; day <= count; day++) {
      const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      const holiday = feast.get(month + '-' + day) || null;
      const weekend = dow === 0 || dow === 6;
      const auto = weekend || (holiday && settings.holidaysAsWeekend) ? 'duty' : 'work';
      days.push({
        day, dow, holiday, weekend,
        label: DOW[dow],
        type: overrides[day] || auto,
        credit: !weekend && !holiday,
      });
    }
    return days;
  }

  /* Norma: dni pn–pt minus święta w tygodniu minus święta w sobotę, razy dzienny wymiar. */
  function monthNorm(days, settings) {
    const workdays = days.filter((d) => !d.weekend && !d.holiday).length;
    const saturdayFeasts = days.filter((d) => d.dow === 6 && d.holiday).length;
    const lowered = settings.saturdayFeastLowersNorm ? saturdayFeasts : 0;
    const normDays = workdays - lowered;
    return { workdays, saturdayFeasts, lowered, normDays, minutes: normDays * settings.dailyNormMinutes };
  }

  /* ---------- Model miesiąca ---------- */

  function emptyMonth() {
    return { people: [], cells: {}, dayTypes: {} };
  }

  function buildProblem(settings, ym, month) {
    const days = calendar(ym, settings, month.dayTypes);
    const norm = monthNorm(days, settings);
    const T = days.length;
    const P = month.people.length;
    const grid = new Array(P * T).fill(EMPTY);
    const pinned = new Array(P * T).fill(0);
    const credit = new Array(P * T).fill(0);
    const spans = {
      [D]: shiftSpan(settings.shifts.D),
      [N]: shiftSpan(settings.shifts.N),
      [R]: shiftSpan(settings.shifts.R),
    };
    /* W: stała wartość. C: godziny zmiany, którą zastąpiło L4; wpisane z góry bierze godziny R, a wolny dzień grafiku daje 0. */
    const creditFor = (cell, t) => {
      const counted = days[t].credit || settings.creditOnDaysOff;
      if (cell.s === 'W') return counted ? settings.creditMinutes : 0;
      if (cell.s !== 'C') return 0;
      if (cell.base === undefined) return counted ? spans[R].minutes : 0;
      return cell.base ? spans[CODE[cell.base]].minutes : 0;
    };
    month.people.forEach((person, p) => {
      const row = (month.cells && month.cells[person.id]) || {};
      for (let t = 0; t < T; t++) {
        const cell = row[t + 1];
        if (!cell) continue;
        grid[p * T + t] = CODE[cell.s] || EMPTY;
        pinned[p * T + t] = cell.pin ? 1 : 0;
        credit[p * T + t] = creditFor(cell, t);
      }
    });
    return {
      ym,
      settings,
      days,
      norm,
      T,
      P,
      people: month.people.map((person) => ({
        id: person.id,
        name: person.name,
        etat: Number(person.etat) || 0,
        nights: Number.isFinite(Number(person.nights)) ? Number(person.nights) : settings.defaultNights,
      })),
      grid,
      pinned,
      credit,
      spans,
      transitions: transitionTable(settings, spans),
      demand: days.map((day) => demandFor(day, settings)),
    };
  }

  function demandFor(day, settings) {
    if (day.type === 'duty') {
      return { nights: settings.duty.nights, dMin: settings.duty.d, dMax: settings.duty.d, core: settings.duty.d };
    }
    const w = settings.weekday;
    return { nights: w.nights, dMin: w.dMin, dMax: w.dMax, core: w.core };
  }

  /* Dla każdej pary kolejnych dni: 0 = dozwolone, 1 = za krótki odpoczynek, 2 = zakazane następstwo. */
  function transitionTable(settings, spans) {
    const table = new Array(36).fill(0);
    const minRest = settings.minRestHours * 60;
    for (const a of [D, N, R]) {
      for (const b of [D, N, R]) {
        const rest = 1440 + spans[b].start - spans[a].end;
        if (rest < minRest) table[a * 6 + b] = 1;
        else if (a === N && b !== N) table[a * 6 + b] = 2;
        else if (b === N && ((a === D && settings.banNightAfterD) || (a === R && settings.banNightAfterR))) table[a * 6 + b] = 2;
      }
    }
    return table;
  }

  function restBetween(problem, a, b) {
    return 1440 + problem.spans[b].start - problem.spans[a].end;
  }

  /* ---------- Raport ---------- */

  function report(problem, gridOverride) {
    const { days, people, T, P, settings, spans, norm } = problem;
    const grid = gridOverride || problem.grid;
    const errors = [];
    const warnings = [];

    const perDay = days.map((day, t) => {
      const count = { D: 0, N: 0, R: 0, W: 0, C: 0 };
      for (let p = 0; p < P; p++) {
        const v = grid[p * T + t];
        if (v) count[SYMBOLS[v]]++;
      }
      return { ...count, core: count.D + count.R, demand: problem.demand[t], day };
    });

    const perPerson = people.map((person, p) => {
      let worked = 0, credited = 0, nights = 0, twelve = 0, duty = 0;
      for (let t = 0; t < T; t++) {
        const v = grid[p * T + t];
        if (v === D || v === N || v === R) {
          worked += spans[v].minutes;
          if (v === N) nights++;
          if (v !== R) twelve++;
          if (days[t].type === 'duty') duty++;
        } else {
          credited += problem.credit[p * T + t];
        }
      }
      const target = Math.round(norm.minutes * person.etat);
      const total = worked + credited;
      return { person, worked, credited, total, target, balance: total - target, nights, twelve, duty };
    });

    const dayName = (t) => days[t].label + ' ' + days[t].day;

    perDay.forEach((info, t) => {
      const need = info.demand;
      const where = { day: t };
      if (info.N !== need.nights) {
        errors.push({ ...where, kind: 'coverage', text: dayName(t) + ': noc ma ' + info.N + ' z ' + need.nights + ' os.' });
      }
      if (info.core !== need.core) {
        errors.push({ ...where, kind: 'coverage', text: dayName(t) + ': w godzinach dziennych jest ' + info.core + ' z ' + need.core + ' os.' });
      }
      if (info.D < need.dMin || info.D > need.dMax) {
        const range = need.dMin === need.dMax ? String(need.dMin) : need.dMin + '–' + need.dMax;
        errors.push({ ...where, kind: 'coverage', text: dayName(t) + ': D ma ' + info.D + ' os., potrzeba ' + range });
      }
    });

    people.forEach((person, p) => {
      const stats = perPerson[p];
      let run = 0;
      weekRanges(days).forEach(([first, last]) => {
        let worked = 0;
        for (let t = first; t <= last; t++) {
          const v = grid[p * T + t];
          if (v === D || v === N || v === R) worked += spans[v].minutes;
        }
        if (settings.weeklyLimitMinutes && worked > settings.weeklyLimitMinutes) {
          warnings.push({ person: p, day: first, kind: 'week', text: person.name + ': ' + fmtMinutes(worked) + ' pracy w tygodniu ' + days[first].day + '–' + days[last].day });
        }
      });
      for (let t = 0; t < T; t++) {
        const v = grid[p * T + t];
        const works = v === D || v === N || v === R;
        run = works ? run + 1 : 0;
        if (run === settings.maxConsecutive + 1) {
          warnings.push({ person: p, day: t, kind: 'streak', text: person.name + ': ponad ' + settings.maxConsecutive + ' dni pracy pod rząd, do ' + dayName(t) });
        }
        if (t > 0 && works) {
          const prev = grid[p * T + t - 1];
          const verdict = problem.transitions[prev * 6 + v];
          if (verdict === 1) {
            errors.push({ person: p, day: t, kind: 'rest', text: person.name + ': ' + SYMBOLS[v] + ' po ' + SYMBOLS[prev] + ' w ' + dayName(t) + ' daje odpoczynek ' + fmtMinutes(Math.max(0, restBetween(problem, prev, v))) + ', minimum to ' + settings.minRestHours + ':00' });
          } else if (verdict === 2) {
            errors.push({ person: p, day: t, kind: 'rest', text: person.name + ': ' + SYMBOLS[v] + ' po ' + SYMBOLS[prev] + ' w ' + dayName(t) + ' jest zakazane' });
          }
        }
      }
      if (stats.nights > settings.maxNights) {
        errors.push({ person: p, kind: 'nightCap', text: person.name + ': ' + stats.nights + ' nocki, maksimum to ' + settings.maxNights });
      } else if (Math.abs(stats.nights - person.nights) > 1) {
        warnings.push({ person: p, kind: 'nights', text: person.name + ': ' + stats.nights + ' nocki, cel ' + person.nights });
      }
      if (Math.abs(stats.balance) > settings.toleranceMinutes) {
        const word = stats.balance > 0 ? 'ponad normę' : 'poniżej normy';
        warnings.push({ person: p, kind: 'hours', text: person.name + ': ' + fmtMinutes(Math.abs(stats.balance)) + ' ' + word });
      }
    });

    return { errors, warnings, perDay, perPerson };
  }

  /* Tygodnie od poniedziałku do niedzieli, przycięte do miesiąca. Nocka liczy się do dnia, w którym się zaczyna. */
  function weekRanges(days) {
    const ranges = [];
    let first = 0;
    days.forEach((day, t) => {
      if (t > 0 && day.dow === 1) {
        ranges.push([first, t - 1]);
        first = t;
      }
    });
    ranges.push([first, days.length - 1]);
    return ranges;
  }

  /* Porównanie zapotrzebowania z tym, co da zespół, jeszcze przed generowaniem. */
  function balance(problem) {
    const { demand, spans, people, norm, T, P } = problem;
    let needMin = 0, needMax = 0, nights = 0;
    demand.forEach((need) => {
      nights += need.nights;
      const base = need.nights * spans[N].minutes;
      needMin += base + need.dMin * spans[D].minutes + (need.core - need.dMin) * spans[R].minutes;
      needMax += base + need.dMax * spans[D].minutes + (need.core - need.dMax) * spans[R].minutes;
    });
    let supply = 0, wanted = 0;
    people.forEach((person, p) => {
      wanted += person.nights;
      let target = norm.minutes * person.etat;
      for (let t = 0; t < T; t++) target -= problem.credit[p * T + t];
      supply += Math.max(0, target);
    });
    return { nights, wanted, needMin, needMax, supply, people: P, normMinutes: norm.minutes };
  }

  /* ---------- Generator ---------- */

  /* Odpoczynek i obsada muszą przebijać każdą sumę kar miękkich, także przy dużym saldzie. */
  const WEIGHT = {
    rest: 60000000,
    cover: 20000000,
    streak: 2500,
    week: 5000,     // za każdą godzinę ponad limit tygodniowy
    nights: 30000,
    hours: 260,     // za (odchyłka w godzinach)²
    duty: 3000,     // za (odchyłka od średniej liczby dyżurów w weekendy i święta)²
    twelve: 12,     // za (odchyłka od średniej liczby zmian 12-godzinnych)²
  };

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function solve(problem, options) {
    const opts = options || {};
    const timeMs = opts.timeMs || 3000;
    const rng = mulberry32(opts.seed === undefined ? (Math.random() * 2 ** 32) >>> 0 : opts.seed);
    const { T, P, days, people, settings, spans, norm, demand, pinned } = problem;
    if (!P || !T) return { grid: problem.grid.slice(), iterations: 0, passes: 0 };

    const clock = opts.now || (() => Date.now());
    const started = clock();
    const bad = problem.transitions.map((v) => (v ? 1 : 0));
    const dur = [0, spans[D].minutes, spans[N].minutes, spans[R].minutes, 0, 0];
    const isDuty = days.map((d) => (d.type === 'duty' ? 1 : 0));
    const maxRun = settings.maxConsecutive;
    const maxNights = settings.maxNights;

    const base = new Array(P).fill(0);       // godziny z W i C
    const weekLimit = settings.weeklyLimitMinutes || 0;
    const weekOf = new Int8Array(T);
    weekRanges(days).forEach(([first, last], index) => {
      for (let t = first; t <= last; t++) weekOf[t] = index;
    });
    const targetMin = people.map((person) => norm.minutes * person.etat);
    const targetNights = people.map((person) => person.nights);
    for (let p = 0; p < P; p++) {
      for (let t = 0; t < T; t++) {
        base[p] += problem.credit[p * T + t];
      }
    }

    /* Wartości W i C są zawsze ręczne, więc wolne komórki dostają tylko pusto, D, N albo R. */
    const start = new Int8Array(P * T);
    for (let i = 0; i < P * T; i++) start[i] = pinned[i] ? problem.grid[i] : EMPTY;

    const freeOnDay = [];
    for (let t = 0; t < T; t++) {
      const list = [];
      for (let p = 0; p < P; p++) if (!pinned[p * T + t]) list.push(p);
      freeOnDay.push(list);
    }

    /* Średnie do wyrównywania obciążeń liczone tylko wśród osób, które mogą pracować. */
    const activePeople = people.filter((person) => person.etat > 0).length || 1;
    const totalDuty = days.reduce((sum, day, t) => sum + (day.type === 'duty' ? demand[t].nights + demand[t].dMin : 0), 0);
    const avgDuty = totalDuty / activePeople;
    const totalTwelve = demand.reduce((sum, need) => sum + need.nights + (need.dMin + need.dMax) / 2, 0);
    const avgTwelve = totalTwelve / activePeople;

    const g = new Int8Array(P * T);
    const cD = new Int16Array(T), cN = new Int16Array(T), cR = new Int16Array(T);
    const personCost = new Float64Array(P);
    const dayCost = new Float64Array(T);

    function costOfPerson(p) {
      const offset = p * T;
      let cost = 0, mins = base[p], nights = 0, duty = 0, twelve = 0, run = 0, prev = 0;
      let week = 0, weekMins = 0;
      for (let t = 0; t < T; t++) {
        const v = g[offset + t];
        if (weekOf[t] !== week) {
          if (weekLimit && weekMins > weekLimit) cost += ((weekMins - weekLimit) / 60) * WEIGHT.week;
          week = weekOf[t];
          weekMins = 0;
        }
        if (v >= D && v <= R) {
          mins += dur[v];
          weekMins += dur[v];
          if (v === N) nights++;
          if (v !== R) twelve++;
          if (isDuty[t]) duty++;
          run++;
          if (run > maxRun) cost += WEIGHT.streak;
        } else {
          run = 0;
        }
        if (bad[prev * 6 + v]) cost += WEIGHT.rest;
        prev = v;
      }
      if (weekLimit && weekMins > weekLimit) cost += ((weekMins - weekLimit) / 60) * WEIGHT.week;
      const dev = (mins - targetMin[p]) / 60;
      if (nights > maxNights) cost += (nights - maxNights) * WEIGHT.rest;
      const nightGap = nights - targetNights[p];
      const dutyGap = duty - avgDuty;
      const twelveGap = twelve - avgTwelve;
      return cost
        + dev * dev * WEIGHT.hours
        + nightGap * nightGap * WEIGHT.nights
        + dutyGap * dutyGap * WEIGHT.duty
        + twelveGap * twelveGap * WEIGHT.twelve;
    }

    function costOfDay(t) {
      const need = demand[t];
      const dn = cD[t], nn = cN[t], rr = cR[t];
      let misses = Math.abs(nn - need.nights) + Math.abs(dn + rr - need.core);
      if (dn < need.dMin) misses += need.dMin - dn;
      else if (dn > need.dMax) misses += dn - need.dMax;
      return misses * WEIGHT.cover;
    }

    function bump(t, v, delta) {
      if (v === D) cD[t] += delta;
      else if (v === N) cN[t] += delta;
      else if (v === R) cR[t] += delta;
    }

    function recount() {
      cD.fill(0); cN.fill(0); cR.fill(0);
      for (let p = 0; p < P; p++) for (let t = 0; t < T; t++) bump(t, g[p * T + t], 1);
      let total = 0;
      for (let p = 0; p < P; p++) { personCost[p] = costOfPerson(p); total += personCost[p]; }
      for (let t = 0; t < T; t++) { dayCost[t] = costOfDay(t); total += dayCost[t]; }
      return total;
    }

    /* Start zachłanny: najpierw noce dla osób z największym brakiem, potem obsada dnia. */
    function seedPass() {
      g.set(start);
      const given = new Int16Array(P);
      for (let t = 0; t < T; t++) {
        const need = demand[t];
        const has = { [D]: 0, [N]: 0, [R]: 0 };
        for (let p = 0; p < P; p++) {
          const v = g[p * T + t];
          if (v >= D && v <= R) has[v]++;
          if (v === N) given[p]++;
        }
        const pick = (value, count) => {
          for (let i = 0; i < count; i++) {
            const options = freeOnDay[t]
              .filter((p) => g[p * T + t] === EMPTY && !(t > 0 && bad[g[p * T + t - 1] * 6 + value]) && !(value === N && given[p] >= maxNights))
              .map((p) => ({ p, score: rng() + (value === N ? (targetNights[p] - given[p]) * 3 : 0) }))
              .sort((a, b) => b.score - a.score);
            if (!options.length) return;
            g[options[0].p * T + t] = value;
            if (value === N) given[options[0].p]++;
            has[value]++;
          }
        };
        pick(N, Math.max(0, need.nights - has[N]));
        const wantD = need.dMin + Math.floor(rng() * (need.dMax - need.dMin + 1));
        pick(D, Math.max(0, wantD - has[D]));
        pick(R, Math.max(0, need.core - has[D] - has[R]));
      }
    }

    function anneal(iterations, tempHigh, tempLow) {
      let cost = recount();
      let best = cost;
      const snapshot = g.slice();
      const ratio = Math.pow(tempLow / tempHigh, 1 / Math.max(1, iterations >>> 10));
      let temp = tempHigh;
      for (let i = 0; i < iterations; i++) {
        if ((i & 1023) === 0) {
          if (i) temp *= ratio;
          if (cost < best) { best = cost; snapshot.set(g); }
        }
        const t = Math.floor(rng() * T);
        const free = freeOnDay[t];
        const size = free.length;
        if (!size) continue;
        const roll = rng();
        if (roll < 0.74 && size > 1) {
          /* Zamiana dwóch osób w obrębie jednego dnia nie zmienia obsady dnia. */
          const p1 = free[Math.floor(rng() * size)];
          const p2 = free[Math.floor(rng() * size)];
          const i1 = p1 * T + t, i2 = p2 * T + t;
          const v1 = g[i1], v2 = g[i2];
          if (v1 === v2) continue;
          g[i1] = v2; g[i2] = v1;
          const c1 = costOfPerson(p1), c2 = costOfPerson(p2);
          const delta = c1 + c2 - personCost[p1] - personCost[p2];
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            personCost[p1] = c1; personCost[p2] = c2;
            cost += delta;
          } else {
            g[i1] = v1; g[i2] = v2;
          }
        } else {
          const p = free[Math.floor(rng() * size)];
          const idx = p * T + t;
          const old = g[idx];
          let next;
          if (roll < 0.92) {
            if (old === D) next = R;
            else if (old === R) next = D;
            else continue;
          } else {
            next = Math.floor(rng() * 4);   // pusto, D, N albo R
            if (next === old) continue;
          }
          g[idx] = next;
          bump(t, old, -1); bump(t, next, 1);
          const cp = costOfPerson(p), cd = costOfDay(t);
          const delta = cp + cd - personCost[p] - dayCost[t];
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            personCost[p] = cp; dayCost[t] = cd;
            cost += delta;
          } else {
            g[idx] = old;
            bump(t, next, -1); bump(t, old, 1);
          }
        }
      }
      if (cost < best) { best = cost; snapshot.set(g); }
      g.set(snapshot);
      return recount();
    }

    /* Tempo mierzymy na krótkim przebiegu, żeby czas był podobny na telefonie i komputerze. */
    seedPass();
    const probeAt = clock();
    anneal(60000, 4000, 2000);
    const probeMs = Math.max(1, clock() - probeAt);
    const speed = 60000 / probeMs;
    const iterations = Math.max(150000, Math.floor((speed * timeMs) / 4));

    let bestCost = Infinity;
    let bestGrid = null;
    let passes = 0, total = 60000;
    do {
      seedPass();
      const cost = anneal(iterations, 6000, 2);
      passes++;
      total += iterations;
      if (cost < bestCost) { bestCost = cost; bestGrid = g.slice(); }
      if (opts.onProgress) opts.onProgress({ passes, cost: bestCost, share: Math.min(1, (clock() - started) / timeMs) });
    } while (clock() - started + iterations / speed < timeMs * 1.1);

    return { grid: Array.from(bestGrid), cost: bestCost, passes, iterations: total };
  }

  /* ---------- Eksport .ics ---------- */

  function icsEscape(text) {
    return String(text).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }

  function icsFold(line) {
    const parts = [];
    let current = '', bytes = 0;
    for (const ch of line) {
      const size = new TextEncoder().encode(ch).length;
      if (bytes + size > 73) {
        parts.push(current);
        current = ' ';
        bytes = 1;
      }
      current += ch;
      bytes += size;
    }
    parts.push(current);
    return parts.join('\r\n');
  }

  function icsDate(year, month, day) {
    return year + String(month).padStart(2, '0') + String(day).padStart(2, '0');
  }

  function icsMoment(year, month, day, minutes) {
    const date = new Date(Date.UTC(year, month - 1, day) + Math.floor(minutes / 1440) * 86400000);
    const rest = minutes % 1440;
    return icsDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
      + 'T' + String(Math.floor(rest / 60)).padStart(2, '0') + String(rest % 60).padStart(2, '0') + '00';
  }

  function buildIcs(problem, personIndex, stamp) {
    const { T, days, spans, settings, people, ym } = problem;
    const { year, month } = parseYm(ym);
    const person = people[personIndex];
    const dtstamp = stamp || new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const titles = {
      [D]: 'Zmiana D', [N]: 'Zmiana N', [R]: 'Zmiana R', [W]: 'Wolne/urlop', [C]: 'Chorobowe',
    };
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Grafik//PL',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:' + icsEscape('Grafik ' + person.name),
      'X-WR-TIMEZONE:Europe/Warsaw',
      'BEGIN:VTIMEZONE',
      'TZID:Europe/Warsaw',
      'BEGIN:DAYLIGHT',
      'TZOFFSETFROM:+0100',
      'TZOFFSETTO:+0200',
      'TZNAME:CEST',
      'DTSTART:19700329T020000',
      'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
      'END:DAYLIGHT',
      'BEGIN:STANDARD',
      'TZOFFSETFROM:+0200',
      'TZOFFSETTO:+0100',
      'TZNAME:CET',
      'DTSTART:19701025T030000',
      'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
      'END:STANDARD',
      'END:VTIMEZONE',
    ];
    for (let t = 0; t < T; t++) {
      const v = problem.grid[personIndex * T + t];
      if (!v) continue;
      const day = days[t].day;
      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + ym + '-' + day + '-' + person.id + '@grafik');
      lines.push('DTSTAMP:' + dtstamp);
      if (v === W || v === C) {
        const next = new Date(Date.UTC(year, month - 1, day + 1));
        lines.push('DTSTART;VALUE=DATE:' + icsDate(year, month, day));
        lines.push('DTEND;VALUE=DATE:' + icsDate(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()));
        lines.push('TRANSP:TRANSPARENT');
        lines.push('SUMMARY:' + icsEscape(titles[v]));
      } else {
        const shift = settings.shifts[SYMBOLS[v]];
        lines.push('DTSTART;TZID=Europe/Warsaw:' + icsMoment(year, month, day, spans[v].start));
        lines.push('DTEND;TZID=Europe/Warsaw:' + icsMoment(year, month, day, spans[v].end));
        lines.push('SUMMARY:' + icsEscape(titles[v] + ' ' + fmtClock(shift.start) + '–' + fmtClock(shift.end)));
      }
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.map(icsFold).join('\r\n') + '\r\n';
  }

  return {
    EMPTY, D, N, R, W, C, SYMBOLS, CODE, MONTHS,
    defaultSettings, emptyMonth, parseTime, fmtMinutes, fmtClock, shiftSpan,
    easter, holidays, calendar, monthNorm, parseYm, shiftYm, monthLabel, monthLabelGen,
    buildProblem, report, balance, weekRanges, solve, buildIcs,
  };
});
