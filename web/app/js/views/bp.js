// บันทึกความดัน: a group's blood-pressure log. Three screens:
//   #/bp?ctx=<group>          the log by day, the latest reading, photos without numbers
//   #/bp/chart?ctx=<group>    the dashboard: averages, trend and charts by date
//   #/bp/<id|new>?ctx=<group> one reading: its photo, numbers, time, whose; edit or delete
// Only the group's members get the data (the server checks with LINE).

import { h, clear, glyph, uid, srOnly } from '../dom.js';
import { api, ApiError } from '../api.js';
import { formatDay, formatTime, zoned, addDays, isDayKey, validTime } from '../../../shared/dates.js';
import { bpLevel, pulseLevel, summarize, dailySeries, trend, validReading, usable, isRecent, averageLevel } from '../../../shared/bp.js';
import { topBar, loader, emptyState, banner } from '../ui.js';
import { timeChart, yRange, COLORS } from '../bpChart.js';

const RANGES = [['7', 'bpRange7'], ['30', 'bpRange30'], ['90', 'bpRange90'], ['all', 'bpRangeAll']];

/** The group to show: ?ctx=, or the only group with the log. */
function groupOf(app, route) {
  const groups = (app.session?.contexts || []).filter((c) => c.type === 'group' && c.bp);
  const q = route.query.get('ctx');
  if (q) return { id: q, name: groups.find((g) => g.id === q)?.name || '', groups };
  if (groups.length === 1) return { id: groups[0].id, name: groups[0].name, groups };
  return { id: '', name: '', groups };
}

function pickGroup(app, groups, target) {
  const T = app.T;
  if (!groups.length) return emptyState({ title: T('bpTitle'), ex: T('bpNoGroups') });
  return h('section', { class: 'card' }, h('h2', { style: { fontSize: '17px' } }, T('bpPickGroup')),
    ...groups.map((g) => h('a', { class: 'li', href: `#/${target}?ctx=${encodeURIComponent(g.id)}` }, h('span', { class: 'grow' }, g.name))));
}

const q = (ctx, extra = '') => `?ctx=${encodeURIComponent(ctx)}${extra}`;
const valueText = (r) => (r.status === 'check' || !r.sys ? '?/?' : `${r.sys}/${r.dia}`);

function levelPill(T, level) {
  return level ? h('span', { class: `lvl lvl-${level}` }, T(`b_bp_level_${level}`)) : null;
}

/** Tabs between the log and the charts, keeping the group and person. */
function tabs(app, ctx, on, who) {
  const T = app.T;
  const w = who ? `&who=${encodeURIComponent(who)}` : '';
  return h('div', { class: 'seg', role: 'tablist', 'aria-label': T('bpTitle') },
    h('button', { role: 'tab', type: 'button', class: on === 'log' ? 'on' : '', 'aria-selected': String(on === 'log'), onclick: () => app.go(`bp${q(ctx, w)}`) }, h('span', null, T('bpLogTab'))),
    h('button', { role: 'tab', type: 'button', class: on === 'chart' ? 'on' : '', 'aria-selected': String(on === 'chart'), onclick: () => app.go(`bp/chart${q(ctx, w)}`) }, h('span', null, T('bpChartTab'))));
}

/**
 * Photos are fetched with the session (the server checks the person is still
 * in the group) into in-memory URLs, loaded when they scroll into view, kept
 * once per photo and size while the screen is open, and released when it
 * closes. There is no public link to a photo.
 */
function photoLoader(ctx) {
  const cache = new Map(); // `${id}:${size}` -> Promise<object URL>
  const watched = new Set();
  let dead = false;
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); watched.delete(e.target); fetchInto(e.target); }
  }, { rootMargin: '200px' }) : null;
  function url(id, size) {
    const key = `${id}:${size}`;
    if (!cache.has(key)) {
      const p = api.blob(`/bp/${encodeURIComponent(id)}/photo`, { query: { ctx, size } }).then((b) => URL.createObjectURL(b));
      p.catch(() => cache.delete(key)); // a later view may try again
      cache.set(key, p);
    }
    return cache.get(key);
  }
  // Images from an earlier repaint that left the page stop being watched. A
  // new list is built before it is put on the page, so look once it is there.
  let sweep = 0;
  function sweepSoon() {
    clearTimeout(sweep);
    sweep = setTimeout(() => { for (const old of watched) if (!old.isConnected) { io.unobserve(old); watched.delete(old); } }, 1000);
  }
  function fetchInto(img) {
    url(img.dataset.id, img.dataset.size)
      .then((u) => { if (!dead) img.src = u; })
      .catch(() => { img.classList.add('nophoto'); });
  }
  return {
    /** An <img> that gets its photo when it comes near the screen (no src until then: the box shows its background). */
    img(r, size, attrs) {
      const img = h('img', { ...attrs, 'data-id': r.id, 'data-size': size });
      if (io) { io.observe(img); watched.add(img); sweepSoon(); } else fetchInto(img);
      return img;
    },
    /** The larger photo in a sheet on this page (a new tab is often blocked in LINE's browser). */
    view(app, r) {
      const big = h('img', { class: 'hero big', alt: app.T('bpPhoto'), 'data-id': r.id, 'data-size': 'l' });
      app.sheet(() => big, { title: app.T('bpPhoto') });
      fetchInto(big);
    },
    destroy() {
      dead = true;
      clearTimeout(sweep);
      io?.disconnect();
      watched.clear();
      for (const p of cache.values()) p.then((u) => URL.revokeObjectURL(u), () => {});
      cache.clear();
    },
  };
}

/** After a filter repaint, put keyboard focus back on the chosen chip of the same group. */
function keepChipFocus(root, paint) {
  const group = document.activeElement?.closest?.('[role=radiogroup]')?.getAttribute('aria-label');
  paint();
  if (group) root.querySelector(`[role=radiogroup][aria-label="${CSS.escape(group)}"] [aria-checked="true"]`)?.focus();
}

function personChips(app, people, who, onPick) {
  const T = app.T;
  if (people.length < 2) return null;
  const chips = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': T('bpPerson') });
  for (const p of ['', ...people]) {
    chips.append(h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(who === p), onclick: () => onPick(p) }, p || T('bpAll')));
  }
  return chips;
}

// -------------------------------------------------------------------- log

export function renderBp(app, route) {
  const T = app.T;
  const lang = app.lang;
  const g = groupOf(app, route);
  const el = h('div', { class: 'stack', style: { gap: '14px' } });
  el.append(topBar(app, T('bpTitle'), { back: 'me' }));
  if (!g.id) { el.append(pickGroup(app, g.groups, 'bp')); return { el }; }
  if (g.name) el.append(h('p', { class: 'sm muted', style: { marginTop: '-8px' } }, g.name));
  let who = route.query.get('who') || '';
  let shownDays = 14;
  const photos = photoLoader(g.id);
  const tabSlot = h('div');
  el.append(tabSlot);
  // One stable host for the list, so filter repaints always land on the page.
  const listHost = h('div');
  const l = loader(app, {
    fetch: (signal) => api.get('/bp', { query: { ctx: g.id }, signal }),
    render: (data) => { clear(listHost); listHost.append(body(data)); return listHost; },
  });
  el.append(l.el);
  l.run();
  const paintTabs = () => { clear(tabSlot); tabSlot.append(tabs(app, g.id, 'log', who)); };
  paintTabs();
  const fab = h('a', { class: 'btn pri fab', href: `#/bp/new${q(g.id)}` }, glyph('plus', { size: 20 }), T('bpAdd'));
  fab.querySelector('img').style.filter = 'brightness(0) invert(1)';

  function body(data) {
    const wrap = h('div', { class: 'stack', style: { gap: '14px' } });
    const list = who ? data.readings.filter((r) => r.person === who) : data.readings;
    const chips = personChips(app, data.people, who, (p) => {
      who = p;
      app.setQuery({ who: p || null });
      paintTabs();
      keepChipFocus(listHost, () => { clear(listHost); listHost.append(body(data)); });
    });
    if (chips) wrap.append(chips);
    if (!data.readings.length) {
      wrap.append(emptyState({ title: T('bpEmptyH'), ex: T('bpEmptyB') }));
      wrap.append(h('p', { class: 'xs muted' }, T('bpPrivacy')));
      return wrap;
    }
    const checks = list.filter((r) => r.status === 'check');
    const ok = list.filter((r) => r.status === 'ok');
    const latest = ok[0];
    if (latest) wrap.append(latestCard(latest, new Date(Date.parse(data.now))));
    if (checks.length) {
      wrap.append(h('section', { class: 'card', style: { boxShadow: 'inset 5px 0 0 var(--soon), 0 3px 0 var(--ink)' } },
        h('h2', { style: { fontSize: '17px' } }, T('bpCheckH')), h('p', { class: 'sm' }, T('bpCheckB')),
        ...checks.map((r) => row(r))));
    }
    // By day, newest first.
    const days = new Map();
    for (const r of ok) {
      const k = zoned(r.takenAt, app.tz).key;
      if (!days.has(k)) days.set(k, []);
      days.get(k).push(r);
    }
    const today = app.today();
    const dayList = [...days.entries()];
    const listSlot = h('div', { class: 'stack', style: { gap: '8px' } });
    const paintDays = () => {
      clear(listSlot);
      for (const [k, rs] of dayList.slice(0, shownDays)) {
        const label = k === today ? `${T('today')} · ${formatDay(k, lang, 'dm')}` : k === addDays(today, -1) ? `${T('bpYesterday')} · ${formatDay(k, lang, 'dm')}` : formatDay(k, lang);
        listSlot.append(h('h2', { style: { fontSize: '16px', marginTop: '6px' } }, label), ...rs.map((r) => row(r)));
      }
      if (dayList.length > shownDays) {
        listSlot.append(h('button', { class: 'btn blk', type: 'button', onclick: () => { shownDays += 14; paintDays(); } }, T('bpMore', { n: dayList.length - shownDays })));
      }
    };
    paintDays();
    wrap.append(listSlot);
    wrap.append(h('p', { class: 'xs muted' }, T('b_bp_guide')), h('p', { class: 'xs muted' }, T('bpPrivacy')));
    return wrap;
  }

  function latestCard(r, now) {
    const level = bpLevel(r.sys, r.dia);
    const z = zoned(r.takenAt, app.tz);
    return h('a', { class: 'card bplatest', href: `#/bp/${encodeURIComponent(r.id)}${q(g.id)}`, style: { textDecoration: 'none', color: 'inherit' } },
      h('span', { class: 'xs muted' }, T('bpLatest')),
      h('div', { class: 'row', style: { flexWrap: 'nowrap', alignItems: 'center', gap: '12px' } },
        h('div', { class: 'grow' },
          h('div', { class: 'row', style: { gap: '8px', alignItems: 'baseline' } }, h('b', { class: `bpv lv-${level}` }, valueText(r)), h('span', { class: 'sm muted' }, 'mmHg'), levelPill(T, level)),
          r.pulse ? h('p', { class: 'sm' }, `${T('bpPulse')} ${r.pulse} ${T('bpPerMin')}`) : null,
          h('p', { class: 'xs muted' }, [r.person, `${formatDay(z.key, app.lang, 'dm')} ${formatTime(z.hm, app.lang)}`].filter(Boolean).join(' · ')),
          r.irregular ? h('p', { class: 'sm', style: { color: 'var(--urgent)' } }, `⚠ ${T('b_bp_irregular')}`) : null),
        r.hasPhoto ? photos.img(r, 's', { class: 'bpthumb', alt: T('bpPhoto'), width: 72, height: 72 }) : null),
      // Urgent advice only for a reading from the last few hours.
      level === 'veryhigh' ? (isRecent(r, now)
        ? h('p', { class: 'sm', style: { color: 'var(--urgent)', fontWeight: '600' } }, T('b_bp_veryHighNote'))
        : h('p', { class: 'sm' }, T('b_bp_veryHighOld'))) : null);
  }

  function row(r) {
    const level = r.status === 'check' ? '' : bpLevel(r.sys, r.dia);
    const z = zoned(r.takenAt, app.tz);
    const pl = pulseLevel(r.pulse);
    return h('a', { class: `bprow${r.status === 'check' ? ' check' : ''}`, href: `#/bp/${encodeURIComponent(r.id)}${q(g.id)}` },
      h('b', { class: 'tm' }, formatTime(z.hm, app.lang).replace(' น.', '')),
      h('div', { class: 'stack', style: { gap: '0' } },
        h('span', { class: 'row', style: { gap: '8px' } }, h('b', { class: `bpv sm lv-${level}` }, valueText(r)), levelPill(T, level),
          r.irregular ? h('span', { class: 'tag u', title: T('b_bp_irregular') }, h('span', { 'aria-hidden': 'true' }, '⚠'), srOnly(T('b_bp_irregular'))) : null),
        h('span', { class: 'xs muted' }, [
          r.status === 'check' ? (r.guess ? T('bpGuess', { v: `${r.guess.sys}/${r.guess.dia}` }) : T('bpCheckRow')) : '',
          r.pulse ? `${T('bpPulse')} ${r.pulse}${pl && pl !== 'normal' ? ` (${T(`b_bp_pulse_${pl}`)})` : ''}` : '',
          r.person,
          r.status === 'check' ? formatDay(z.key, app.lang, 'dm') : '',
        ].filter(Boolean).join(' · '))),
      r.hasPhoto ? photos.img(r, 's', { class: 'bpthumb sm', alt: '', width: 44, height: 44 }) : h('span'));
  }

  return { el, fab, destroy: () => { l.destroy(); photos.destroy(); } };
}

// -------------------------------------------------------------- dashboard

export function renderBpChart(app, route) {
  const T = app.T;
  const lang = app.lang;
  const g = groupOf(app, route);
  const el = h('div', { class: 'stack', style: { gap: '14px' } });
  el.append(topBar(app, T('bpTitle'), { back: 'me' }));
  if (!g.id) { el.append(pickGroup(app, g.groups, 'bp/chart')); return { el }; }
  if (g.name) el.append(h('p', { class: 'sm muted', style: { marginTop: '-8px' } }, g.name));
  let who = route.query.get('who') || '';
  let range = RANGES.some(([k]) => k === route.query.get('range')) ? route.query.get('range') : '30';
  const tabSlot = h('div');
  el.append(tabSlot);
  const paintTabs = () => { clear(tabSlot); tabSlot.append(tabs(app, g.id, 'chart', who)); };
  paintTabs();
  let data = null;
  const slot = h('div', { class: 'stack', style: { gap: '14px' } });
  const l = loader(app, {
    fetch: (signal) => api.get('/bp', { query: { ctx: g.id }, signal }),
    render: (d) => { data = d; paint(); return slot; },
  });
  el.append(l.el);
  l.run();

  function paint() {
    clear(slot);
    const chips = personChips(app, data.people, who, (p) => { who = p; app.setQuery({ who: p || null }); paintTabs(); keepChipFocus(slot, paint); });
    if (chips) slot.append(chips);
    const rangeChips = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': T('bpRangeLabel') });
    for (const [k, label] of RANGES) {
      rangeChips.append(h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': String(range === k), onclick: () => { range = k; app.setQuery({ range: k === '30' ? null : k }); keepChipFocus(slot, paint); } }, T(label)));
    }
    slot.append(rangeChips);

    const now = new Date(Date.parse(data.now));
    const days = range === 'all' ? null : Number(range);
    const mine = (who ? data.readings.filter((r) => r.person === who) : data.readings).filter(usable);
    const inRange = days ? mine.filter((r) => Date.parse(r.takenAt) > now.getTime() - days * 86_400_000) : mine;
    if (!inRange.length) {
      slot.append(emptyState({ title: T('bpNoData'), ex: data.readings.length ? '' : T('bpEmptyB') }));
      return;
    }
    const sum = summarize(inRange, { timeZone: app.tz });
    const tr = days ? trend(mine, { now, days }) : null;

    // Tiles: average, pulse, count, highest / lowest, change.
    // A home average over enough readings is also judged against 135/85.
    const levelText = (lv) => (lv === 'homehigh' ? T('bpHomeHigh') : lv ? T(`b_bp_level_${lv}`) : '');
    const levelClass = (lv) => `lv-${lv === 'homehigh' ? 'high' : lv}`;
    const avgLevel = averageLevel(sum);
    const tile = (label, value, sub, cls = '') => h('div', { class: `st ${cls}` }, h('span', null, label), h('b', null, value), sub ? h('span', { class: 'xs' }, sub) : null);
    const when = (x) => (x ? formatDay(zoned(x.takenAt, app.tz).key, lang, 'dm') : '');
    const change = !tr ? '' : tr.dSys === null ? T('bpNoPrev') : tr.dSys >= 3 ? T('bpUp', { d: tr.dSys }) : tr.dSys <= -3 ? T('bpDown', { d: -tr.dSys }) : T('bpSame');
    slot.append(h('div', { class: 'stats' },
      tile(T('bpAvg'), `${sum.sys}/${sum.dia}`, levelText(avgLevel), levelClass(avgLevel)),
      tile(T('bpAvgPulse'), sum.pulse ? String(sum.pulse) : T('bpNone'), T('bpPerMin')),
      tile(T('bpHighest'), sum.highest ? `${sum.highest.sys}/${sum.highest.dia}` : T('bpNone'), when(sum.highest)),
      tile(T('bpLowest'), sum.lowest ? `${sum.lowest.sys}/${sum.lowest.dia}` : T('bpNone'), when(sum.lowest)),
      tile(T('bpCount'), String(sum.n), days ? T(RANGES.find(([k]) => k === range)[1]) : T('bpRangeAll')),
      tr ? tile(T('bpVsPrev'), tr.dSys === null ? T('bpNone') : `${tr.dSys > 0 ? '+' : ''}${tr.dSys}/${tr.dDia > 0 ? '+' : ''}${tr.dDia}`, change, tr.dSys >= 3 ? 'up' : '') : null));

    // Charts: every reading when there are few, else one point per day.
    const perDay = inRange.length > 45;
    const daily = perDay ? dailySeries(inRange, { timeZone: app.tz }) : null;
    const pts = (k) => (perDay
      ? daily.filter((d) => d[k]).map((d) => ({ t: Date.parse(`${d.day}T12:00:00Z`), v: d[k], tip: `${formatDay(d.day, lang, 'dm')}: ${d[k]} (${d.n} ${T('bpTimes')})` }))
      : inRange.filter((r) => r[k]).map((r) => { const z = zoned(r.takenAt, app.tz); return { t: Date.parse(r.takenAt), v: Number(r[k]), tip: `${formatDay(z.key, lang, 'dm')} ${z.hm}: ${r[k]}` }; }));
    const xLabel = (t) => formatDay(zoned(new Date(t).toISOString(), app.tz).key, lang, 'dm');
    const first = formatDay(zoned(inRange.at(-1).takenAt, app.tz).key, lang, 'dm');
    const last = formatDay(zoned(inRange[0].takenAt, app.tz).key, lang, 'dm');
    const sys = pts('sys');
    const dia = pts('dia');
    const yr = yRange([...sys, ...dia].map((p) => p.v), { refs: [140, 90] });
    slot.append(h('section', { class: 'card' },
      h('h2', { style: { fontSize: '17px' } }, T('bpChartBp')),
      h('div', { class: 'legend' },
        h('span', null, h('i', { class: 'lg-sys' }), T('bpSys')),
        h('span', null, h('i', { class: 'lg-dia' }), T('bpDia'))),
      timeChart({
        series: [{ label: 'SYS', color: COLORS.sys, points: sys }, { label: 'DIA', color: COLORS.dia, points: dia, shape: 'square' }],
        refs: [{ v: 140, label: '140' }, { v: 90, label: '90' }], ...yr, xLabel,
        ariaLabel: T('bpChartAria', { what: T('bpChartBp'), n: sys.length, from: first, to: last }),
      }),
      h('p', { class: 'xs muted' }, `${perDay ? T('bpDailyNote') : T('bpEachNote')} · ${T('bpRef')}`)));

    const pulse = pts('pulse');
    if (pulse.length) {
      const pr = yRange(pulse.map((p) => p.v), { step: 20, floor: 30 });
      slot.append(h('section', { class: 'card' },
        h('h2', { style: { fontSize: '17px' } }, T('bpChartPulse')),
        timeChart({ series: [{ label: T('bpPulse'), color: COLORS.pulse, points: pulse }], ...pr, xLabel, ariaLabel: T('bpChartAria', { what: T('bpChartPulse'), n: pulse.length, from: first, to: last }) })));
    }

    // Morning against afternoon / evening.
    const part = (label, p) => {
      const lv = p.n ? averageLevel(p) : '';
      return h('div', { class: `st ${lv ? levelClass(lv) : ''}` }, h('span', null, label), h('b', null, p.n ? `${p.sys}/${p.dia}` : T('bpNone')),
        h('span', { class: 'xs' }, p.n ? `${p.n} ${T('bpTimes')}${p.pulse ? ` · ${T('bpPulse')} ${p.pulse}` : ''}` : ''),
        lv ? h('span', { class: 'xs' }, levelText(lv)) : null);
    };
    slot.append(h('div', { class: 'stats' }, part(T('bpMorning'), sum.morning), part(T('bpEvening'), sum.evening)));

    // How the readings spread over the levels.
    const order = ['low', 'normal', 'elevated', 'high', 'veryhigh'];
    const bars = h('div', { class: 'lvbar', role: 'img', 'aria-label': order.filter((k) => sum.levels[k]).map((k) => `${T(`b_bp_level_${k}`)} ${sum.levels[k]}`).join(', ') });
    for (const k of order) if (sum.levels[k]) bars.append(h('i', { class: `lvl-${k}`, style: { flex: String(sum.levels[k]) } }));
    slot.append(h('section', { class: 'card' }, h('h2', { style: { fontSize: '17px' } }, T('bpLevels')), bars,
      h('div', { class: 'legend' }, ...order.filter((k) => sum.levels[k]).map((k) => h('span', null, h('i', { class: `lg-lvl lvl-${k}` }), `${T(`b_bp_level_${k}`)} ${sum.levels[k]}`))),
      h('p', { class: 'xs muted' }, T('b_bp_guide'))));

    // The numbers behind the charts, by day.
    const table = h('table', { class: 'bptable' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, T('bpDay')), h('th', { scope: 'col' }, 'SYS/DIA'), h('th', { scope: 'col' }, T('bpPulse')), h('th', { scope: 'col' }, T('bpTimes')))),
      h('tbody', null, dailySeries(inRange, { timeZone: app.tz }).reverse().map((d) => h('tr', null,
        h('td', null, formatDay(d.day, lang, 'dm')), h('td', { class: `lv-${bpLevel(d.sys, d.dia)}` }, `${d.sys}/${d.dia}`), h('td', null, d.pulse || T('bpNone')), h('td', null, String(d.n))))));
    slot.append(h('details', { class: 'panel' }, h('summary', { style: { fontWeight: '600', cursor: 'pointer', minHeight: '44px', display: 'flex', alignItems: 'center' } }, T('bpTable')), table));
  }

  return { el, destroy: () => l.destroy() };
}

// ----------------------------------------------------------------- editor

export function renderBpReading(app, route) {
  const T = app.T;
  const lang = app.lang;
  const g = groupOf(app, route);
  const id = route.parts[0] !== 'new' ? route.parts[0] : null;
  const el = h('div', { class: 'stack', style: { gap: '14px' } });
  const form = { sys: '', dia: '', pulse: '', date: app.today(), time: zoned(app.now(), app.tz).hm, person: '', note: '', irregular: false, dirty: false, item: null };
  const photos = photoLoader(g.id);
  app.setGuard(() => form.dirty, { body: T('leaveBodyPlain') });
  const back = async () => {
    if (form.dirty) {
      const ok = await app.confirm({ title: T('leaveTitle'), body: T('leaveBodyPlain'), no: T('leaveNo'), yes: T('leaveYes'), danger: true });
      if (!ok) return;
    }
    app.setGuard(null);
    app.go(`bp${q(g.id)}`);
  };
  el.append(topBar(app, id ? T('bpEdit') : T('bpNew'), { back }));
  if (!g.id) { el.append(pickGroup(app, g.groups, 'bp')); return { el }; }
  const slot = h('div', { class: 'stack', style: { gap: '14px' } });
  el.append(slot);
  if (!id) { slot.append(editor()); return { el, destroy: () => photos.destroy() }; }
  const l = loader(app, {
    fetch: async (signal) => {
      const d = await api.get('/bp', { query: { ctx: g.id }, signal });
      const r = d.readings.find((x) => x.id === id);
      if (!r) throw new ApiError('http', { status: 404, code: 'not_found' });
      return r;
    },
    render: (r) => {
      const z = zoned(r.takenAt, app.tz);
      const seed = r.status === 'check' && r.guess ? r.guess : r;
      Object.assign(form, {
        item: r, sys: seed.sys ? String(seed.sys) : '', dia: seed.dia ? String(seed.dia) : '', pulse: seed.pulse ? String(seed.pulse) : '',
        date: z.key, time: z.hm, person: r.person, note: r.note, irregular: r.irregular,
      });
      return editor();
    },
  });
  slot.append(l.el);
  l.run();
  return { el, destroy: () => { l.destroy(); photos.destroy(); } };

  function editor() {
    const wrap = h('div', { class: 'stack', style: { gap: '14px' } });
    const r = form.item;
    if (r?.status === 'check') wrap.append(banner('warn', { iconSrc: '/app/img/alert.svg', title: T('bpCheckRow'), body: r.guess ? T('bpGuess', { v: `${r.guess.sys}/${r.guess.dia}${r.guess.pulse ? ` ${r.guess.pulse}` : ''}` }) : T('bpCheckB') }));
    if (r?.hasPhoto) {
      const open = h('button', { class: 'btn sm', type: 'button' }, T('bpOpenPhoto'));
      open.addEventListener('click', () => photos.view(app, r));
      wrap.append(h('figure', { class: 'card', style: { margin: 0 } },
        photos.img(r, 'l', { class: 'hero', alt: T('bpPhoto') }),
        h('figcaption', { class: 'row xs muted' }, h('span', { class: 'grow' }, [T(`bpFrom_${r.source}`), r.displayTime ? T('bpMonitorClock', { t: r.displayTime.replace('T', ' ') }) : ''].filter(Boolean).join(' · ')), open)));
    } else if (r) {
      wrap.append(h('p', { class: 'xs muted' }, `${T(`bpFrom_${r.source}`)} · ${T('bpNoPhoto')}`));
    }
    const err = h('p', { class: 'err-t', role: 'alert', hidden: true });
    const numField = (key, label, { optional = false } = {}) => {
      const fid = uid(`bp-${key}`);
      const inp = h('input', { id: fid, class: 'inp', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 3, value: form[key], autocomplete: 'off', 'aria-describedby': 'bp-err', style: { fontSize: '22px', fontWeight: '700', textAlign: 'center' } });
      inp.addEventListener('input', () => { form[key] = inp.value.replace(/\D/g, ''); inp.value = form[key]; form.dirty = true; });
      return { inp, node: h('div', { class: 'field', style: { flex: '1', minWidth: '0' } }, h('label', { for: fid, class: optional ? '' : '' }, label), inp) };
    };
    const s = numField('sys', T('bpSysL'));
    const d = numField('dia', T('bpDiaL'));
    const p = numField('pulse', T('bpPulseL'), { optional: true });
    err.id = 'bp-err';
    wrap.append(h('div', { class: 'row', style: { flexWrap: 'nowrap', alignItems: 'flex-end' } }, s.node, h('b', { 'aria-hidden': 'true', style: { fontSize: '28px', paddingBottom: '8px' } }, '/'), d.node), p.node);
    const dId = uid('bp-date');
    const tId = uid('bp-time');
    const dInp = h('input', { id: dId, class: 'inp', type: 'date', value: form.date, max: app.today() });
    const tInp = h('input', { id: tId, class: 'inp', type: 'time', value: form.time });
    dInp.addEventListener('input', () => { form.date = dInp.value; form.dirty = true; });
    tInp.addEventListener('input', () => { form.time = tInp.value; form.dirty = true; });
    wrap.append(h('div', { class: 'row', style: { flexWrap: 'nowrap' } },
      h('div', { class: 'field', style: { flex: '1', minWidth: '0' } }, h('label', { for: dId }, T('bpDate')), dInp),
      h('div', { class: 'field', style: { flex: '1', minWidth: '0' } }, h('label', { for: tId }, T('bpTime')), tInp)));
    const pId = uid('bp-person');
    const pInp = h('input', { id: pId, class: 'inp', type: 'text', maxlength: 30, value: form.person, placeholder: T('bpPersonPh'), autocomplete: 'off' });
    pInp.addEventListener('input', () => { form.person = pInp.value; form.dirty = true; });
    wrap.append(h('div', { class: 'field' }, h('label', { for: pId }, T('bpPerson')), pInp));
    const iId = uid('bp-irr');
    const iInp = h('input', { id: iId, type: 'checkbox', checked: form.irregular });
    iInp.addEventListener('change', () => { form.irregular = iInp.checked; form.dirty = true; });
    wrap.append(h('label', { class: 'rc', for: iId }, iInp, h('span', null, h('b', null, T('bpIrregularL')))));
    const nId = uid('bp-note');
    const nInp = h('input', { id: nId, class: 'inp', type: 'text', maxlength: 200, value: form.note, autocomplete: 'off' });
    nInp.addEventListener('input', () => { form.note = nInp.value; form.dirty = true; });
    wrap.append(h('div', { class: 'field' }, h('label', { for: nId }, T('bpNote')), nInp));

    const preview = h('p', { class: 'sm', 'aria-live': 'polite' });
    const paintPreview = () => {
      const level = validReading({ sys: Number(form.sys), dia: Number(form.dia), pulse: form.pulse ? Number(form.pulse) : null }) ? bpLevel(form.sys, form.dia) : '';
      clear(preview);
      if (level) preview.append(levelPill(T, level), ' ', h('span', { class: 'xs muted' }, T('b_bp_guide')));
    };
    for (const i of [s.inp, d.inp, p.inp]) i.addEventListener('input', paintPreview);
    paintPreview();
    wrap.append(preview, err);

    const save = h('button', { class: 'btn pri blk big', type: 'button' }, T('save'));
    save.addEventListener('click', async () => {
      const vals = { sys: Number(form.sys), dia: Number(form.dia), pulse: form.pulse ? Number(form.pulse) : null };
      const show = (msg) => { err.hidden = !msg; err.textContent = msg ? `! ${msg}` : ''; for (const i of [s.inp, d.inp, p.inp]) i.setAttribute('aria-invalid', String(Boolean(msg) && msg === T('bpErrValues'))); };
      if (!validReading(vals)) return show(T('bpErrValues'));
      if (!isDayKey(form.date) || !validTime(form.time)) return show(T('bpErrWhen'));
      show('');
      save.disabled = true;
      save.textContent = T('saving');
      const body = { ...vals, date: form.date, time: form.time, person: form.person.trim(), note: form.note, irregular: form.irregular };
      try {
        const res = id ? await api.patch(`/bp/${encodeURIComponent(id)}`, body, { query: { ctx: g.id } }) : await api.post('/bp', body, { query: { ctx: g.id } });
        form.dirty = false;
        app.setGuard(null);
        app.toast(res.duplicate ? T('tBpDup') : T('tBpSaved'));
        app.go(`bp${q(g.id)}`);
      } catch (e) {
        save.disabled = false;
        save.textContent = T('save');
        const f = e instanceof ApiError && e.status === 400 ? e.body?.fields || {} : null;
        if (f?.when) return show(T('bpErrWhen'));
        if (f) return show(T('bpErrValues'));
        show(e instanceof ApiError && e.isNetwork ? T('tOpFailNet') : T('tOpFail'));
      }
    });
    wrap.append(save);
    if (id) {
      const del = h('button', { class: 'btn dan', type: 'button', 'aria-haspopup': 'dialog' }, T('bpDelete'));
      del.addEventListener('click', async () => {
        const ok = await app.confirm({ title: T('bpDelQ', { v: valueText(form.item) }), body: T('bpDelB'), no: T('cancelL'), yes: T('bpDelete'), danger: true, run: () => api.del(`/bp/${encodeURIComponent(id)}`, { query: { ctx: g.id } }) });
        if (ok) { form.dirty = false; app.setGuard(null); app.toast(T('tBpDeleted')); app.go(`bp${q(g.id)}`); }
      });
      wrap.append(del);
    }
    wrap.append(h('p', { class: 'xs muted' }, T('bpPrivacy')));
    return wrap;
  }
}
