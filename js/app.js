/* Grafik: interfejs. Reguły i generator są w engine.js. */
(function () {
  'use strict';

  const E = window.GrafikEngine;
  const STORE_KEY = 'grafik.v1';
  const UNDO_LIMIT = 30;

  const $ = (selector) => document.querySelector(selector);

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([key, value]) => {
      if (value === undefined || value === null || value === false) return;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    });
    children.flat().forEach((child) => {
      if (child === null || child === undefined) return;
      node.append(child);
    });
    return node;
  }

  function newId() {
    return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function currentYm() {
    const now = new Date();
    return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  }

  /* ---------- Stan ---------- */

  function mergeSettings(saved) {
    const base = E.defaultSettings();
    if (!saved || typeof saved !== 'object') return base;
    const { treatRAsDay, ...kept } = saved;   // ustawienie ze starszej wersji, zastąpione przez banNightAfterR
    return {
      ...base,
      ...kept,
      shifts: {
        D: { ...base.shifts.D, ...(saved.shifts && saved.shifts.D) },
        N: { ...base.shifts.N, ...(saved.shifts && saved.shifts.N) },
        R: { ...base.shifts.R, ...(saved.shifts && saved.shifts.R) },
      },
      weekday: { ...base.weekday, ...saved.weekday },
      duty: { ...base.duty, ...saved.duty },
    };
  }

  function cleanMonth(raw) {
    const month = E.emptyMonth();
    if (!raw || typeof raw !== 'object') return month;
    if (Array.isArray(raw.people)) {
      month.people = raw.people
        .filter((person) => person && typeof person === 'object')
        .map((person) => ({
          id: String(person.id || newId()),
          name: String(person.name || '').slice(0, 60),
          etat: Number.isFinite(Number(person.etat)) ? Number(person.etat) : 1,
          nights: Number.isFinite(Number(person.nights)) ? Number(person.nights) : 2,
        }));
    }
    if (raw.cells && typeof raw.cells === 'object') {
      Object.entries(raw.cells).forEach(([id, row]) => {
        if (!row || typeof row !== 'object') return;
        const clean = {};
        Object.entries(row).forEach(([day, cell]) => {
          if (cell && typeof cell === 'object' && cell.s in E.CODE) {
            clean[day] = cell.pin ? { s: cell.s, pin: true } : { s: cell.s };
            if (cell.s === 'C' && ['', 'D', 'N', 'R'].includes(cell.base)) clean[day].base = cell.base;
          }
        });
        month.cells[id] = clean;
      });
    }
    if (raw.dayTypes && typeof raw.dayTypes === 'object') {
      Object.entries(raw.dayTypes).forEach(([day, type]) => {
        if (type === 'work' || type === 'duty') month.dayTypes[day] = type;
      });
    }
    return month;
  }

  function cleanState(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.months !== 'object' || raw.months === null) return null;
    const months = {};
    /* Starsze zapisy: cel nocek był 3, a teraz jest 2 przy maksimum 3. N dzień po D było zakazane. */
    const before = !raw.settings || raw.settings.maxNights === undefined;
    Object.entries(raw.months).forEach(([ym, month]) => {
      if (!/^\d{4}-\d{2}$/.test(ym)) return;
      months[ym] = cleanMonth(month);
      if (before) months[ym].people.forEach((person) => { if (person.nights === 3) person.nights = 2; });
    });
    const settings = mergeSettings(raw.settings);
    if (before && settings.defaultNights === 3) settings.defaultNights = 2;
    if (!(raw.version >= 2)) settings.banNightAfterD = false;
    return {
      version: 2,
      settings,
      months,
      current: /^\d{4}-\d{2}$/.test(raw.current) ? raw.current : currentYm(),
    };
  }

  function loadState() {
    try {
      const text = localStorage.getItem(STORE_KEY);
      if (text) {
        const parsed = cleanState(JSON.parse(text));
        if (parsed) return parsed;
      }
    } catch (error) {
      /* Bez dostępu do pamięci przeglądarki aplikacja działa dalej do zamknięcia karty. */
    }
    return { version: 2, settings: E.defaultSettings(), months: {}, current: currentYm() };
  }

  const state = loadState();
  const undoStack = [];
  let saveTimer = 0;

  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(state));
      } catch (error) {
        say('Przeglądarka nie zapisała danych. Użyj przycisku Zapisz plik.');
      }
    }, 150);
  }

  function month(ym) {
    const key = ym || state.current;
    if (!state.months[key]) state.months[key] = E.emptyMonth();
    return state.months[key];
  }

  function remember() {
    undoStack.push(JSON.stringify(state.months));
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    $('#undo').disabled = false;
  }

  function undo() {
    const last = undoStack.pop();
    if (!last) return;
    state.months = JSON.parse(last);
    $('#undo').disabled = !undoStack.length;
    renderAll();
    say('Cofnięto ostatnią zmianę.');
  }

  /* ---------- Komunikaty ---------- */

  let statusTimer = 0;

  function say(text, sticky) {
    const box = $('#status');
    box.textContent = text;
    box.classList.add('show');
    clearTimeout(statusTimer);
    if (!sticky) statusTimer = setTimeout(() => box.classList.remove('show'), 4200);
  }

  function hours(minutes) {
    return E.fmtMinutes(minutes);
  }

  function peopleWord(count) {
    if (count === 1) return 'osoba';
    const last = count % 10, tens = count % 100;
    return last >= 2 && last <= 4 && (tens < 12 || tens > 14) ? 'osoby' : 'osób';
  }

  /* ---------- Stemple ---------- */

  let activeStamp = 'W';

  function stampList() {
    const s = state.settings;
    const span = (shift) => E.fmtClock(shift.start) + '–' + E.fmtClock(shift.end);
    return [
      { key: 'D', title: 'D', detail: span(s.shifts.D), swatch: 's-D' },
      { key: 'N', title: 'N', detail: span(s.shifts.N), swatch: 's-N' },
      { key: 'R', title: 'R', detail: span(s.shifts.R), swatch: 's-R' },
      { key: 'W', title: 'Wolne, urlop', detail: hours(s.creditMinutes) + ' godz.', swatch: 's-W' },
      { key: 'C', title: 'Chorobowe', detail: 'godziny z grafiku', swatch: 's-C' },
      { key: 'off', title: 'Bez zmiany', detail: 'bez godzin', mark: '–', swatch: 'off' },
      { key: 'auto', title: 'Odblokuj', detail: 'dla generatora', mark: '', swatch: 'auto' },
    ];
  }

  function renderStamps() {
    const row = $('#stamps');
    row.replaceChildren();
    stampList().forEach((stamp) => {
      row.append(el('button', {
        type: 'button',
        class: 'stamp',
        role: 'radio',
        'aria-checked': String(stamp.key === activeStamp),
        title: 'Skrót: ' + (stamp.key === 'off' ? 'minus' : stamp.key === 'auto' ? 'Delete' : stamp.key),
        onclick: () => { activeStamp = stamp.key; renderStamps(); },
      },
      el('span', { class: 'swatch cell ' + stamp.swatch, text: stamp.mark === undefined ? stamp.key : stamp.mark }),
      el('span', { class: stamp.title === stamp.key ? 'stamp-text plain' : 'stamp-text' }, stamp.title, el('small', { text: stamp.detail }))));
    });
    const legend = $('#printLegend');
    legend.replaceChildren();
    stampList().slice(0, 5).forEach((stamp) => {
      legend.append(el('span', {}, el('b', { class: 'cell ' + stamp.swatch, text: stamp.key }), ' ', stamp.title === stamp.key ? stamp.detail : stamp.title + ', ' + stamp.detail));
    });
  }

  /* ---------- Miesiąc ---------- */

  function renderMonthPicker() {
    const { year, month: m } = E.parseYm(state.current);
    const monthSelect = $('#monthSelect');
    monthSelect.replaceChildren(...E.MONTHS.map((name, index) => {
      const option = el('option', { value: index + 1, text: name });
      option.selected = index + 1 === m;
      return option;
    }));
    const yearSelect = $('#yearSelect');
    const known = Object.keys(state.months).map((ym) => E.parseYm(ym).year);
    const low = Math.min(year - 1, new Date().getFullYear() - 1, ...known);
    const high = Math.max(year + 2, new Date().getFullYear() + 2, ...known);
    const years = [];
    for (let y = low; y <= high; y++) years.push(y);
    yearSelect.replaceChildren(...years.map((y) => {
      const option = el('option', { value: y, text: y });
      option.selected = y === year;
      return option;
    }));
    fitSelect(monthSelect);
    fitSelect(yearSelect);
    document.title = 'Grafik ' + E.monthLabel(state.current);
    $('#printTitle').textContent = 'Grafik: ' + E.monthLabel(state.current);
  }

  /* Lista ma szerokość najdłuższej opcji, więc dopasowujemy ją do wybranej nazwy. */
  function fitSelect(select) {
    const probe = el('span', { text: select.options[select.selectedIndex].textContent });
    const style = getComputedStyle(select);
    Object.assign(probe.style, {
      position: 'absolute', visibility: 'hidden', whiteSpace: 'pre',
      fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight, letterSpacing: style.letterSpacing,
    });
    document.body.append(probe);
    select.style.width = Math.ceil(probe.getBoundingClientRect().width + 14) + 'px';
    probe.remove();
  }

  function goTo(ym) {
    state.current = ym;
    persist();
    renderAll();
  }

  function previousWithPeople(ym) {
    const earlier = Object.keys(state.months)
      .filter((key) => key < ym && state.months[key].people.length)
      .sort();
    return earlier.length ? earlier[earlier.length - 1] : null;
  }

  function copyPeople(source, target) {
    const from = month(source);
    const into = month(target);
    const known = new Set(into.people.map((person) => person.name.trim().toLowerCase()));
    let added = 0;
    from.people.forEach((person) => {
      if (known.has(person.name.trim().toLowerCase())) return;
      into.people.push({ ...person });
      added++;
    });
    return added;
  }

  /* ---------- Tabela ---------- */

  let cellNodes = [];
  let statNodes = [];
  let countNodes = {};

  function renderTable() {
    const holder = $('#tableScroll');
    const m = month();
    const previous = previousWithPeople(state.current);
    const copyButton = $('#copyPeople');
    copyButton.disabled = !previous;
    copyButton.textContent = previous
      ? 'Kopiuj listę z: ' + E.monthLabel(previous)
      : 'Kopiuj listę z poprzedniego miesiąca';

    if (!m.people.length) {
      cellNodes = [];
      statNodes = [];
      countNodes = {};
      holder.replaceChildren(el('div', { class: 'empty' },
        el('h2', { text: 'Dodaj osoby na ' + E.monthLabel(state.current) }),
        el('p', { text: 'Każdy miesiąc ma własną listę osób i własne prośby. Nowe osoby dopiszesz poniżej.' }),
        el('div', { class: 'row' },
          previous && el('button', { type: 'button', class: 'primary', text: 'Kopiuj listę z: ' + E.monthLabel(previous), onclick: doCopyPeople }),
          el('button', { type: 'button', text: 'Wczytaj przykładowe dane', onclick: loadSample }))));
      return;
    }

    const problem = E.buildProblem(state.settings, state.current, m);
    const colgroup = el('colgroup', {},
      el('col', { class: 'c-name' }),
      problem.days.map(() => el('col', { class: 'c-day' })),
      [1, 2, 3, 4].map(() => el('col', { class: 'c-stat' })));

    const headRow = el('tr', {}, el('th', { scope: 'col', class: 'sticky corner', text: 'Osoba' }));
    problem.days.forEach((day) => {
      const label = (day.holiday ? day.holiday + '. ' : '') + (day.type === 'duty' ? 'Obsada weekendowa' : 'Obsada robocza') + '. Kliknij, aby przełączyć.';
      headRow.append(el('th', { scope: 'col', class: dayClass(day) },
        el('button', { type: 'button', class: 'day-head', title: label, 'aria-label': day.day + ' ' + day.label + '. ' + label, onclick: () => toggleDayType(day) },
          String(day.day), el('small', { text: day.label }))));
    });
    ['Etat', 'Nocki', 'Godz.', 'Saldo'].forEach((text) => headRow.append(el('th', { scope: 'col', class: 'stat-head', text })));

    cellNodes = [];
    statNodes = [];
    const body = el('tbody', {});
    m.people.forEach((person, p) => {
      const row = el('tr', {});
      row.append(el('th', { scope: 'row', class: 'sticky' }, el('div', { class: 'name-cell' },
        el('input', {
          type: 'text', value: person.name, maxlength: 60, 'aria-label': 'Imię i nazwisko',
          oninput: (event) => { person.name = event.target.value; persist(); },
          onchange: () => refresh(),
        }),
        el('button', { type: 'button', class: 'remove', title: 'Usuń ' + person.name, 'aria-label': 'Usuń osobę: ' + person.name, text: '×', onclick: () => removePerson(person) }))));
      const nodes = problem.days.map((day, t) => {
        const button = el('button', { type: 'button', class: 'cell', tabindex: p === 0 && t === 0 ? '0' : '-1', 'data-p': p, 'data-t': t });
        row.append(el('td', { class: dayClass(day) }, button));
        return button;
      });
      cellNodes.push(nodes);

      const nights = el('span', {});
      const hoursCell = el('td', { class: 'stat' });
      const saldo = el('td', { class: 'stat' });
      row.append(
        el('td', { class: 'stat' }, el('input', {
          class: 'wide', type: 'number', min: 0, max: 1.5, step: 0.05, value: person.etat, 'aria-label': 'Etat: ' + person.name,
          onchange: (event) => { remember(); person.etat = clampNumber(event.target.value, 0, 1.5, 1); event.target.value = person.etat; refresh(); },
        })),
        el('td', { class: 'stat' }, nights, '/', el('input', {
          type: 'number', min: 0, max: state.settings.maxNights, value: person.nights, 'aria-label': 'Cel nocek: ' + person.name,
          onchange: (event) => { remember(); person.nights = clampNumber(event.target.value, 0, state.settings.maxNights, state.settings.defaultNights); event.target.value = person.nights; refresh(); },
        })),
        hoursCell,
        saldo);
      statNodes.push({ nights, hoursCell, saldo });
      body.append(row);
    });

    const shifts = state.settings.shifts;
    const coreLabel = E.fmtClock(shifts.R.start) + '–' + E.fmtClock(shifts.R.end);
    const lateLabel = E.fmtClock(shifts.R.end) + '–' + E.fmtClock(shifts.D.end);
    const foot = el('tfoot', {});
    countNodes = {};
    [['core', coreLabel], ['late', lateLabel], ['night', 'Noc']].forEach(([key, label]) => {
      const row = el('tr', {}, el('th', { scope: 'row', class: 'sticky', text: label }));
      countNodes[key] = problem.days.map((day) => {
        const td = el('td', { class: 'count ' + dayClass(day) });
        row.append(td);
        return td;
      });
      row.append(el('td', { colspan: 4 }));
      foot.append(row);
    });

    holder.replaceChildren(el('table', { class: 'roster', style: '--days:' + problem.T }, colgroup, el('thead', {}, headRow), body, foot));
  }

  function dayClass(day) {
    if (day.holiday) return 'is-holiday';
    return day.type === 'duty' ? 'is-duty' : '';
  }

  function clampNumber(value, low, high, fallback) {
    const number = Number(String(value).replace(',', '.'));
    if (!Number.isFinite(number)) return fallback;
    return Math.min(high, Math.max(low, number));
  }

  function toggleDayType(day) {
    remember();
    const m = month();
    const auto = E.calendar(state.current, state.settings, {})[day.day - 1].type;
    const next = day.type === 'duty' ? 'work' : 'duty';
    if (next === auto) delete m.dayTypes[day.day];
    else m.dayTypes[day.day] = next;
    renderAll();
    say(day.day + ' ' + day.label + ': ' + (next === 'duty' ? 'obsada weekendowa' : 'obsada robocza') + '. Wygeneruj grafik ponownie.');
  }

  function removePerson(person) {
    remember();
    const m = month();
    m.people = m.people.filter((item) => item !== person);
    delete m.cells[person.id];
    renderAll();
    say('Usunięto: ' + (person.name || 'osoba bez nazwiska') + '. Możesz to cofnąć.');
  }

  function addPerson(name) {
    remember();
    month().people.push({ id: newId(), name: name.slice(0, 60), etat: 1, nights: state.settings.defaultNights });
    renderAll();
  }

  function doCopyPeople() {
    const source = previousWithPeople(state.current);
    if (!source) return;
    remember();
    const added = copyPeople(source, state.current);
    renderAll();
    say(added ? 'Skopiowano ' + added + ' ' + peopleWord(added) + ' z: ' + E.monthLabel(source) + '.' : 'Wszystkie osoby z tej listy już tu są.');
  }

  /* ---------- Odświeżanie ---------- */

  function cellOf(p, t) {
    const m = month();
    const person = m.people[p];
    return (m.cells[person.id] || {})[t + 1] || null;
  }

  function refresh() {
    const m = month();
    const problem = E.buildProblem(state.settings, state.current, m);
    const result = E.report(problem);
    const flagged = new Set();
    result.errors.forEach((issue) => {
      if (issue.kind === 'rest') flagged.add(issue.person + ':' + issue.day);
    });

    cellNodes.forEach((nodes, p) => {
      nodes.forEach((button, t) => {
        const cell = cellOf(p, t);
        const symbol = cell ? cell.s : '';
        const pinned = Boolean(cell && cell.pin);
        const blankPin = pinned && !symbol;
        button.className = 'cell'
          + (symbol ? ' s-' + symbol : '')
          + (pinned ? ' pin' : '')
          + (blankPin ? ' off' : '')
          + (flagged.has(p + ':' + t) ? ' bad' : '');
        button.textContent = blankPin ? '–' : symbol;
        const day = problem.days[t];
        const state_ = symbol || (blankPin ? 'bez zmiany' : 'puste');
        button.setAttribute('aria-label', (m.people[p].name || 'Osoba') + ', ' + day.day + ' ' + day.label + ': ' + state_ + (pinned ? ', zablokowane' : ''));
        if (symbol === 'C') {
          const minutes = problem.credit[p * problem.T + t];
          button.title = 'Chorobowe, ' + hours(minutes) + (cell.base ? ' ze zmiany ' + cell.base : '');
        } else {
          button.removeAttribute('title');
        }
      });
    });

    statNodes.forEach((nodes, p) => {
      const stats = result.perPerson[p];
      nodes.nights.textContent = String(stats.nights);
      nodes.hoursCell.textContent = hours(stats.total);
      nodes.saldo.textContent = (stats.balance > 0 ? '+' : '') + hours(stats.balance);
      nodes.saldo.classList.toggle('over', Math.abs(stats.balance) > state.settings.toleranceMinutes);
    });

    if (countNodes.core) {
      result.perDay.forEach((info, t) => {
        const need = info.demand;
        const fill = (node, value, ok, title) => {
          node.textContent = String(value);
          node.classList.toggle('short', !ok);
          node.title = title;
        };
        const range = need.dMin === need.dMax ? String(need.dMin) : need.dMin + '–' + need.dMax;
        fill(countNodes.core[t], info.core, info.core === need.core, 'Potrzeba ' + need.core);
        fill(countNodes.late[t], info.D, info.D >= need.dMin && info.D <= need.dMax, 'Potrzeba ' + range);
        fill(countNodes.night[t], info.N, info.N === need.nights, 'Potrzeba ' + need.nights);
      });
    }

    renderFacts(problem);
    renderIssues(result);
    persist();
    return result;
  }

  function renderFacts(problem) {
    const holder = $('#facts');
    holder.replaceChildren();
    const summary = E.balance(problem);
    const { norm } = problem;
    const item = (strong, text, alert) => holder.append(el('li', { class: alert ? 'alert' : '' }, el('b', { text: strong }), ' ', text));

    const normText = norm.normDays + ' dni po ' + hours(state.settings.dailyNormMinutes)
      + (norm.lowered ? ', święto w sobotę odjęło ' + norm.lowered + ' dzień' : '');
    item('Norma ' + hours(norm.minutes) + ':', normText + '.');

    if (!summary.people) return;

    const active = problem.people.filter((person) => person.etat > 0).length || 1;
    const limit = state.settings.maxNights * active;
    if (summary.nights > limit) {
      item('Noce ' + summary.nights + ':', 'przy maksimum ' + state.settings.maxNights + ' na osobę da się obsadzić tylko ' + limit + '.', true);
    } else {
      const low = Math.floor(summary.nights / active);
      const extra = summary.nights - low * active;
      const split = extra ? extra + ' ' + peopleWord(extra) + ' po ' + (low + 1) + ', reszta po ' + low : 'po ' + low + ' na osobę';
      item('Noce ' + summary.nights + ':', split + ', maksimum ' + state.settings.maxNights + '.');
    }

    if (summary.supply < summary.needMin) {
      item('Godziny:', 'obsada wymaga co najmniej ' + hours(summary.needMin) + ', a zespół ma ' + hours(summary.supply) + '. Różnica ' + hours(summary.needMin - summary.supply) + ' to nadgodziny.', true);
    } else if (summary.supply > summary.needMax) {
      const gap = summary.supply - summary.needMax;
      item('Godziny:', 'zespół ma ' + hours(summary.supply) + ', a obsada wymaga najwyżej ' + hours(summary.needMax) + '. To ' + hours(gap / active) + ' na osobę poniżej normy, chyba że dojdą dni W.', true);
    } else {
      item('Godziny:', 'obsada ' + hours(summary.needMin) + ' do ' + hours(summary.needMax) + ', zespół ma ' + hours(summary.supply) + '.');
    }
  }

  function renderIssues(result) {
    const holder = $('#issues');
    holder.replaceChildren();
    if (!month().people.length) return;
    const hasAnyShift = result.perPerson.some((stats) => stats.worked > 0);
    if (!hasAnyShift) return;

    const open = (issue) => {
      const t = issue.day === undefined ? 0 : issue.day;
      const p = issue.person === undefined ? 0 : issue.person;
      const node = cellNodes[p] && cellNodes[p][t];
      if (node) focusCell(node);
    };
    const issueButton = (issue) => el('li', {}, el('button', { type: 'button', class: 'issue', text: issue.text, onclick: () => open(issue) }));

    if (!result.errors.length && !result.warnings.length) {
      holder.append(el('p', { class: 'all-clear', text: 'Wszystkie reguły są spełnione.' }));
      return;
    }

    if (result.errors.length) {
      const count = result.errors.length;
      holder.append(el('h2', { text: count === 1 ? '1 błąd do poprawy' : 'Błędy do poprawy: ' + count }));
      holder.append(el('ul', { class: 'issue-list' }, result.errors.map(issueButton)));
    } else {
      holder.append(el('p', { class: 'all-clear', text: 'Obsada i odpoczynek są w porządku.' }));
    }

    const groups = [
      ['week', 'Ponad ' + hours(state.settings.weeklyLimitMinutes) + ' pracy w tygodniu'],
      ['nights', 'Nocki dalej niż 1 od celu'],
      ['hours', 'Saldo poza dopuszczalną odchyłką'],
      ['streak', 'Za dużo dni pod rząd'],
    ];
    groups.forEach(([kind, title]) => {
      const list = result.warnings.filter((issue) => issue.kind === kind);
      if (!list.length) return;
      holder.append(el('details', { class: 'warn' },
        el('summary', { text: title + ': ' + list.length }),
        el('ul', {}, list.map(issueButton))));
    });
  }

  function renderAll() {
    renderMonthPicker();
    renderStamps();
    renderTable();
    refresh();
    $('#undo').disabled = !undoStack.length;
  }

  /* ---------- Edycja komórek ---------- */

  function applyStamp(p, t, stamp) {
    const m = month();
    const person = m.people[p];
    if (!m.cells[person.id]) m.cells[person.id] = {};
    const row = m.cells[person.id];
    const previous = row[t + 1];
    if (stamp === 'auto') {
      /* Zdjęcie L4 przywraca zmianę, którą zastąpiło. */
      if (previous && previous.s === 'C' && previous.base) row[t + 1] = { s: previous.base };
      else delete row[t + 1];
    } else if (stamp === 'off') {
      row[t + 1] = { s: '', pin: true };
    } else if (stamp === 'C') {
      if (previous && previous.s === 'C') return;
      const cell = { s: 'C', pin: true };
      if (previous && ['D', 'N', 'R'].includes(previous.s)) cell.base = previous.s;
      else if (previous ? previous.s === '' : hasSchedule(m)) cell.base = '';
      row[t + 1] = cell;
    } else {
      row[t + 1] = { s: stamp, pin: true };
    }
  }

  function hasSchedule(m) {
    return Object.values(m.cells).some((row) => Object.values(row).some((cell) => !cell.pin && cell.s));
  }

  function sameStamp(p, t, stamp) {
    const cell = cellOf(p, t);
    if (!cell || !cell.pin) return false;
    return stamp === 'off' ? cell.s === '' : cell.s === stamp;
  }

  function focusCell(node) {
    cellNodes.flat().forEach((button) => { button.tabIndex = -1; });
    node.tabIndex = 0;
    node.focus();
  }

  let painting = null;
  let skipClick = false;

  function cellFrom(target) {
    const node = target && target.closest ? target.closest('.cell[data-p]') : null;
    if (!node) return null;
    return { node, p: Number(node.dataset.p), t: Number(node.dataset.t) };
  }

  function bindGrid() {
    const holder = $('#tableScroll');

    holder.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      const hit = cellFrom(event.target);
      if (!hit) return;
      event.preventDefault();
      focusCell(hit.node);
      remember();
      /* Kliknięcie w taki sam wpis zdejmuje go, a przeciąganie stosuje ten sam tryb dalej. */
      const stamp = sameStamp(hit.p, hit.t, activeStamp) ? 'auto' : activeStamp;
      painting = { stamp, seen: new Set([hit.p + ':' + hit.t]) };
      applyStamp(hit.p, hit.t, stamp);
      skipClick = true;
      refresh();
    });

    holder.addEventListener('pointerover', (event) => {
      if (!painting) return;
      const hit = cellFrom(event.target);
      if (!hit) return;
      const key = hit.p + ':' + hit.t;
      if (painting.seen.has(key)) return;
      painting.seen.add(key);
      applyStamp(hit.p, hit.t, painting.stamp);
      refresh();
    });

    document.addEventListener('pointerup', () => { painting = null; });

    holder.addEventListener('click', (event) => {
      if (skipClick) { skipClick = false; return; }
      const hit = cellFrom(event.target);
      if (!hit) return;
      remember();
      applyStamp(hit.p, hit.t, sameStamp(hit.p, hit.t, activeStamp) ? 'auto' : activeStamp);
      refresh();
    });

    holder.addEventListener('keydown', (event) => {
      const hit = cellFrom(event.target);
      if (!hit || event.ctrlKey || event.metaKey || event.altKey) return;
      const moves = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
      if (moves[event.key]) {
        event.preventDefault();
        const [dp, dt] = moves[event.key];
        const row = cellNodes[hit.p + dp];
        const next = row && row[hit.t + dt];
        if (next) focusCell(next);
        return;
      }
      const key = event.key.toUpperCase();
      let stamp = null;
      if (['D', 'N', 'R', 'W', 'C'].includes(key)) stamp = key;
      else if (event.key === '-') stamp = 'off';
      else if (event.key === 'Delete' || event.key === 'Backspace') stamp = 'auto';
      if (!stamp) return;
      event.preventDefault();
      remember();
      applyStamp(hit.p, hit.t, stamp);
      refresh();
    });
  }

  /* ---------- Generowanie ---------- */

  function runSolver(problem, options, onProgress) {
    return new Promise((resolve) => {
      let finished = false;
      const fallback = () => {
        if (finished) return;
        finished = true;
        setTimeout(() => resolve(E.solve(problem, options)), 30);
      };
      let worker;
      try {
        worker = new Worker('js/worker.js');
      } catch (error) {
        /* Otwarcie z dysku (file://) może blokować Web Workery. */
        fallback();
        return;
      }
      worker.onmessage = (event) => {
        if (event.data.type === 'progress') {
          if (onProgress) onProgress(event.data.progress);
          return;
        }
        finished = true;
        worker.terminate();
        resolve(event.data.result);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        worker.terminate();
        fallback();
      };
      worker.postMessage({ problem, options });
    });
  }

  function applyResult(ym, problem, grid) {
    const m = month(ym);
    m.people.forEach((person, p) => {
      if (!m.cells[person.id]) m.cells[person.id] = {};
      const row = m.cells[person.id];
      for (let t = 0; t < problem.T; t++) {
        if (problem.pinned[p * problem.T + t]) continue;
        const value = grid[p * problem.T + t];
        if (value) row[t + 1] = { s: E.SYMBOLS[value] };
        else delete row[t + 1];
      }
    });
  }

  let busy = false;

  function setBusy(flag) {
    busy = flag;
    ['#generate', '#openRange', '#clearGenerated', '#undo'].forEach((id) => { $(id).disabled = flag; });
    $('#generate').textContent = flag ? 'Liczę…' : 'Generuj grafik';
    if (!flag) $('#undo').disabled = !undoStack.length;
  }

  function verdict(result) {
    const errors = result.errors.length;
    if (!errors) return 'bez błędów obsady i odpoczynku';
    return 'zostało błędów: ' + errors;
  }

  async function generate() {
    if (busy) return;
    if (!month().people.length) {
      say('Najpierw dodaj osoby do tego miesiąca.');
      return;
    }
    setBusy(true);
    say('Układam grafik…', true);
    remember();
    const ym = state.current;
    const problem = E.buildProblem(state.settings, ym, month(ym));
    const solved = await runSolver(problem, { timeMs: 3000 });
    applyResult(ym, problem, solved.grid);
    setBusy(false);
    renderAll();
    const result = E.report(E.buildProblem(state.settings, ym, month(ym)));
    say('Grafik gotowy: ' + verdict(result) + '. Kolejne generowanie da inny wariant.');
  }

  async function generateRange(from, to) {
    if (busy) return;
    const list = [];
    for (let ym = from; ym <= to; ym = E.shiftYm(ym, 1)) list.push(ym);
    setBusy(true);
    remember();
    const skipped = [];
    let errors = 0, done = 0;
    for (const ym of list) {
      if (!month(ym).people.length) {
        const source = previousWithPeople(ym);
        if (source) copyPeople(source, ym);
      }
      if (!month(ym).people.length) {
        skipped.push(E.monthLabel(ym));
        continue;
      }
      say('Układam: ' + E.monthLabel(ym) + ' (' + (done + 1) + ' z ' + list.length + ')', true);
      const problem = E.buildProblem(state.settings, ym, month(ym));
      const solved = await runSolver(problem, { timeMs: 3000 });
      applyResult(ym, problem, solved.grid);
      errors += E.report(E.buildProblem(state.settings, ym, month(ym))).errors.length;
      done++;
    }
    setBusy(false);
    renderAll();
    const parts = ['Gotowe miesiące: ' + done, errors ? 'błędy do poprawy: ' + errors : 'bez błędów obsady i odpoczynku'];
    if (skipped.length) parts.push('bez listy osób: ' + skipped.join(', '));
    say(parts.join('. ') + '.');
  }

  function clearGenerated() {
    remember();
    const m = month();
    Object.values(m.cells).forEach((row) => {
      Object.keys(row).forEach((day) => { if (!row[day].pin) delete row[day]; });
    });
    refresh();
    say('Usunięto wygenerowane zmiany. Prośby i wpisy ręczne zostały.');
  }

  /* ---------- Pliki ---------- */

  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = el('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function saveFile() {
    const stamp = new Date().toISOString().slice(0, 10);
    download('grafik-dane-' + stamp + '.json', JSON.stringify(state, null, 1), 'application/json');
    say('Zapisano plik z danymi. Nie wrzucaj go do publicznego repozytorium.');
  }

  function loadFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let parsed = null;
      try {
        parsed = cleanState(JSON.parse(String(reader.result)));
      } catch (error) {
        parsed = null;
      }
      if (!parsed) {
        say('Ten plik nie zawiera danych grafiku.');
        return;
      }
      remember();
      state.settings = parsed.settings;
      state.months = parsed.months;
      state.current = parsed.current;
      renderAll();
      say('Wczytano dane z pliku. Możesz to cofnąć.');
    };
    reader.readAsText(file);
  }

  function slug(text) {
    return text.toLowerCase()
      .replace(/ł/g, 'l')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'osoba';
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (window.ExcelJS) { resolve(); return; }
      const script = el('script', { src });
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }

  function argb(hex) { return 'FF' + hex.replace('#', '').toUpperCase(); }

  async function exportExcel() {
    try {
      await loadScript('vendor/exceljs.min.js');
    } catch (error) {
      say('Nie udało się wczytać biblioteki Excela.');
      return;
    }
    const ym = state.current;
    const problem = E.buildProblem(state.settings, ym, month(ym));
    const result = E.report(problem);
    const colors = {
      D: ['#FFCF5C', '#10302B'], N: ['#262A6B', '#FFFFFF'], R: ['#9FD8E3', '#10302B'],
      W: ['#BFE0A8', '#10302B'], C: ['#F4AEBB', '#10302B'],
    };
    const book = new window.ExcelJS.Workbook();
    const sheet = book.addWorksheet(E.monthLabel(ym), {
      views: [{ state: 'frozen', xSplit: 1, ySplit: 3 }],
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, margins: { left: 0.3, right: 0.3, top: 0.3, bottom: 0.3, header: 0, footer: 0 } },
    });
    const first = 2;
    const statStart = first + problem.T;
    sheet.getColumn(1).width = 26;
    for (let c = first; c < statStart; c++) sheet.getColumn(c).width = 4.3;
    for (let c = statStart; c < statStart + 4; c++) sheet.getColumn(c).width = 8.5;

    sheet.getCell(1, 1).value = 'Grafik: ' + E.monthLabel(ym);
    sheet.getCell(1, 1).font = { bold: true, size: 15 };

    const border = { style: 'thin', color: { argb: 'FFBCCBC6' } };
    const frame = { top: border, left: border, bottom: border, right: border };
    const tintFor = (day) => (day.holiday ? '#F6DCCF' : day.type === 'duty' ? '#DCE6E3' : null);
    const put = (row, col, value, options) => {
      const cell = sheet.getCell(row, col);
      cell.value = value;
      cell.border = frame;
      cell.alignment = { horizontal: col === 1 ? 'left' : 'center', vertical: 'middle' };
      if (options && options.bold) cell.font = { bold: true, color: options.color ? { argb: argb(options.color) } : undefined };
      if (options && options.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(options.fill) } };
    };

    put(2, 1, 'Osoba', { bold: true });
    sheet.mergeCells(2, 1, 3, 1);
    problem.days.forEach((day, t) => {
      put(2, first + t, day.day, { bold: true, fill: tintFor(day) });
      put(3, first + t, day.label, { fill: tintFor(day) });
    });
    ['Etat', 'Nocki', 'Godziny', 'Saldo'].forEach((title, i) => {
      put(2, statStart + i, title, { bold: true });
      sheet.mergeCells(2, statStart + i, 3, statStart + i);
    });

    problem.people.forEach((person, p) => {
      const row = 4 + p;
      put(row, 1, person.name, { bold: true });
      problem.days.forEach((day, t) => {
        const symbol = E.SYMBOLS[problem.grid[p * problem.T + t]];
        if (symbol) put(row, first + t, symbol, { bold: true, fill: colors[symbol][0], color: colors[symbol][1] });
        else put(row, first + t, '', { fill: tintFor(day) });
      });
      const stats = result.perPerson[p];
      put(row, statStart, person.etat);
      put(row, statStart + 1, stats.nights + '/' + person.nights);
      put(row, statStart + 2, hours(stats.total));
      put(row, statStart + 3, (stats.balance > 0 ? '+' : '') + hours(stats.balance));
    });

    const shifts = state.settings.shifts;
    const footer = [
      [E.fmtClock(shifts.R.start) + '–' + E.fmtClock(shifts.R.end), (info) => info.core],
      [E.fmtClock(shifts.R.end) + '–' + E.fmtClock(shifts.D.end), (info) => info.D],
      ['Noc', (info) => info.N],
    ];
    footer.forEach(([label, read], i) => {
      const row = 4 + problem.P + i;
      put(row, 1, label);
      result.perDay.forEach((info, t) => put(row, first + t, read(info), { fill: tintFor(info.day) }));
    });

    const legendRow = 4 + problem.P + footer.length + 1;
    stampList().slice(0, 5).forEach((stamp, i) => {
      const row = legendRow + i;
      put(row, first, stamp.key, { bold: true, fill: colors[stamp.key][0], color: colors[stamp.key][1] });
      sheet.getCell(row, 1).value = stamp.title === stamp.key ? stamp.detail : stamp.title + ', ' + stamp.detail;
    });

    const buffer = await book.xlsx.writeBuffer();
    download('grafik-' + ym + '.xlsx', buffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    say('Pobrano plik Excel.');
  }

  function exportIcs() {
    const select = $('#icsPerson');
    const p = Number(select.value);
    const m = month();
    if (!m.people[p]) return;
    const problem = E.buildProblem(state.settings, state.current, m);
    download('grafik-' + state.current + '-' + slug(m.people[p].name) + '.ics', E.buildIcs(problem, p), 'text/calendar;charset=utf-8');
    say('Pobrano kalendarz: ' + m.people[p].name + '.');
  }

  /* ---------- Okna ---------- */

  function bindDialogs() {
    document.querySelectorAll('dialog').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target.matches('[data-close]')) dialog.close();
      });
    });

    $('#openSettings').addEventListener('click', () => {
      fillSettings(state.settings);
      $('#settingsError').textContent = '';
      $('#settingsDialog').showModal();
    });
    $('#resetSettings').addEventListener('click', () => fillSettings(E.defaultSettings()));
    $('#settingsForm').addEventListener('submit', (event) => {
      event.preventDefault();
      const next = readSettings(event.target);
      if (typeof next === 'string') {
        $('#settingsError').textContent = next;
        return;
      }
      state.settings = next;
      $('#settingsDialog').close();
      renderAll();
      say('Zapisano ustawienia. Wygeneruj grafik ponownie, żeby je zastosować.');
    });

    $('#openExport').addEventListener('click', () => {
      const m = month();
      const select = $('#icsPerson');
      select.replaceChildren(...m.people.map((person, p) => el('option', { value: p, text: person.name || 'Osoba ' + (p + 1) })));
      $('#exportIcs').disabled = !m.people.length;
      $('#exportDialog').showModal();
    });
    $('#exportPrint').addEventListener('click', () => {
      $('#exportDialog').close();
      setTimeout(() => window.print(), 80);
    });
    $('#exportExcel').addEventListener('click', exportExcel);
    $('#exportIcs').addEventListener('click', exportIcs);

    $('#openRange').addEventListener('click', () => {
      const options = [];
      for (let i = 0; i < 18; i++) options.push(E.shiftYm(state.current, i));
      const build = (selected) => options.map((ym) => {
        const option = el('option', { value: ym, text: E.monthLabel(ym) });
        option.selected = ym === selected;
        return option;
      });
      $('#rangeFrom').replaceChildren(...build(options[0]));
      $('#rangeTo').replaceChildren(...build(options[2]));
      $('#rangeDialog').showModal();
    });
    $('#rangeForm').addEventListener('submit', (event) => {
      const from = $('#rangeFrom').value, to = $('#rangeTo').value;
      if (to < from) {
        event.preventDefault();
        say('Miesiąc końcowy jest wcześniejszy niż początkowy.');
        return;
      }
      generateRange(from, to);
    });
  }

  function fillSettings(s) {
    const form = $('#settingsForm').elements;
    const pad = (text) => {
      const mins = E.parseTime(text);
      return String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
    };
    form.dStart.value = pad(s.shifts.D.start);
    form.dEnd.value = pad(s.shifts.D.end);
    form.nStart.value = pad(s.shifts.N.start);
    form.nEnd.value = pad(s.shifts.N.end);
    form.rStart.value = pad(s.shifts.R.start);
    form.rEnd.value = pad(s.shifts.R.end);
    form.credit.value = hours(s.creditMinutes);
    form.dailyNorm.value = hours(s.dailyNormMinutes);
    form.tolerance.value = hours(s.toleranceMinutes);
    form.weeklyLimit.value = hours(s.weeklyLimitMinutes);
    form.core.value = s.weekday.core;
    form.dMin.value = s.weekday.dMin;
    form.dMax.value = s.weekday.dMax;
    form.weekdayN.value = s.weekday.nights;
    form.dutyD.value = s.duty.d;
    form.dutyN.value = s.duty.nights;
    form.holidaysAsWeekend.checked = s.holidaysAsWeekend;
    form.minRest.value = s.minRestHours;
    form.defaultNights.value = s.defaultNights;
    form.maxNights.value = s.maxNights;
    form.maxConsecutive.value = s.maxConsecutive;
    form.banNightAfterD.checked = s.banNightAfterD;
    form.banNightAfterR.checked = s.banNightAfterR;
    form.saturdayFeastLowersNorm.checked = s.saturdayFeastLowersNorm;
    form.creditOnDaysOff.checked = s.creditOnDaysOff;
  }

  function readSettings(formNode) {
    const form = formNode.elements;
    const clocks = ['dStart', 'dEnd', 'nStart', 'nEnd', 'rStart', 'rEnd'];
    if (clocks.some((name) => E.parseTime(form[name].value) >= 1440 || Number(form[name].value.split(':')[1]) > 59)) {
      return 'Godziny zmian wpisz w formacie 7:25, od 0:00 do 23:59.';
    }
    const next = {
      shifts: {
        D: { start: form.dStart.value, end: form.dEnd.value },
        N: { start: form.nStart.value, end: form.nEnd.value },
        R: { start: form.rStart.value, end: form.rEnd.value },
      },
      creditMinutes: E.parseTime(form.credit.value),
      dailyNormMinutes: E.parseTime(form.dailyNorm.value),
      toleranceMinutes: E.parseTime(form.tolerance.value),
      weeklyLimitMinutes: E.parseTime(form.weeklyLimit.value),
      minRestHours: Number(form.minRest.value),
      weekday: { core: Number(form.core.value), dMin: Number(form.dMin.value), dMax: Number(form.dMax.value), nights: Number(form.weekdayN.value) },
      duty: { d: Number(form.dutyD.value), nights: Number(form.dutyN.value) },
      holidaysAsWeekend: form.holidaysAsWeekend.checked,
      banNightAfterD: form.banNightAfterD.checked,
      banNightAfterR: form.banNightAfterR.checked,
      saturdayFeastLowersNorm: form.saturdayFeastLowersNorm.checked,
      creditOnDaysOff: form.creditOnDaysOff.checked,
      defaultNights: Number(form.defaultNights.value),
      maxNights: Number(form.maxNights.value),
      maxConsecutive: Number(form.maxConsecutive.value),
    };
    if (next.defaultNights > next.maxNights) return 'Cel nocek nie może być większy od maksimum.';
    if (next.weekday.dMin > next.weekday.dMax) return 'Dolna obsada po zakończeniu R nie może być większa od górnej.';
    if (next.weekday.dMax > next.weekday.core) return 'Obsada D nie może być większa od obsady w godzinach R.';
    if (!next.dailyNormMinutes) return 'Dzień normy musi być dłuższy niż zero.';
    return next;
  }

  /* ---------- Przykład ---------- */

  function loadSample() {
    const names = [
      'Anna Przykładowa', 'Barbara Testowa', 'Celina Fikcyjna', 'Dorota Wzorcowa', 'Ewa Próbna',
      'Filip Przykładowy', 'Grażyna Testowa', 'Hanna Fikcyjna', 'Irena Wzorcowa', 'Jan Próbny',
      'Katarzyna Przykładowa', 'Lidia Testowa', 'Maria Fikcyjna', 'Natalia Wzorcowa', 'Olga Próbna',
    ];
    remember();
    const m = month();
    m.people = names.map((name) => ({ id: newId(), name, etat: 1, nights: state.settings.defaultNights }));
    m.cells = {};
    const days = E.calendar(state.current, state.settings, m.dayTypes).filter((day) => day.credit);
    m.people.forEach((person, p) => {
      const row = {};
      const start = (p * 5 + 2) % Math.max(1, days.length - 2);
      row[days[start].day] = { s: 'W', pin: true };
      row[days[start + 1].day] = { s: 'W', pin: true };
      m.cells[person.id] = row;
    });
    const sick = m.cells[m.people[7].id];
    days.slice(8, 11).forEach((day) => { sick[day.day] = { s: 'C', pin: true }; });
    renderAll();
    say('Wczytano fikcyjne dane. Kliknij Generuj grafik.');
  }

  /* ---------- Start ---------- */

  function bind() {
    $('#prevMonth').addEventListener('click', () => goTo(E.shiftYm(state.current, -1)));
    $('#nextMonth').addEventListener('click', () => goTo(E.shiftYm(state.current, 1)));
    const pick = () => goTo($('#yearSelect').value + '-' + String($('#monthSelect').value).padStart(2, '0'));
    $('#monthSelect').addEventListener('change', pick);
    $('#yearSelect').addEventListener('change', pick);

    $('#generate').addEventListener('click', generate);
    $('#undo').addEventListener('click', undo);
    $('#clearGenerated').addEventListener('click', clearGenerated);
    $('#copyPeople').addEventListener('click', doCopyPeople);

    $('#addPerson').addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('#newName');
      const name = input.value.trim();
      if (!name) { input.focus(); return; }
      addPerson(name);
      input.value = '';
      input.focus();
    });

    $('#saveFile').addEventListener('click', saveFile);
    $('#loadFile').addEventListener('click', () => $('#fileInput').click());
    $('#fileInput').addEventListener('change', (event) => {
      const file = event.target.files[0];
      if (file) loadFile(file);
      event.target.value = '';
    });

    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.target.matches('input')) {
        event.preventDefault();
        undo();
      }
    });

    bindGrid();
    bindDialogs();
  }

  bind();
  renderAll();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(renderMonthPicker);
})();
