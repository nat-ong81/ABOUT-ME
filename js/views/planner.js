// 06 Planner: which products were used each day (morning / evening) and how
// the skin reacted. One document per day in the 'plan' store:
//   { id: 'YYYY-MM-DD', am: [{ inv, name }], pm: [...], reactions: [], note }
// Products come from Inventory; each inventory item keeps its highlight colour.

import { h } from '../ui/dom.js';
import { db } from '../storage/index.js';
import { PLAN_COLORS, PLAN_REACTIONS } from '../config.js';
import { navigate } from '../router.js';
import { spread, act, filters, field, input, textarea, formActions, sectionLabel, toast } from '../ui/components.js';
import { inventoryView } from '../domain/model.js';
import { toISO, parseISO, todayISO, MONTHS, pad2, fmtDate, uid } from '../util.js';

const HOME = { label: 'Home', href: '#/' };
const PLANNER = { label: 'Planner', href: '#/planner' };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !!parseISO(s);
const mondayOf = (d) => { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// An item's own colour, or a steady one picked from its id.
export function colorOf(item) {
  if (item?.color && PLAN_COLORS.some((c) => c.hex === item.color)) return item.color;
  let n = 0;
  for (const ch of String(item?.id || '')) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return PLAN_COLORS[n % PLAN_COLORS.length].hex;
}
const tint = (el, hex) => { el.style.setProperty('--c', hex); return el; };

async function load() {
  const [plan, inventory, products] = await Promise.all(['plan', 'inventory', 'products'].map((s) => db.all(s)));
  const byId = new Map(products.map((p) => [p.id, p]));
  const label = (i) => { const v = inventoryView(i, byId); return [v.brand, v.name].filter(Boolean).join(' '); };
  return { days: new Map(plan.map((d) => [d.id, d])), inv: new Map(inventory.map((i) => [i.id, i])), inventory, byId, label };
}

// An entry is an inventory item { inv, name } or a typed-in one { cid, name, color }.
const keyOf = (e) => e.inv || e.cid;
const entryColor = (e, ctx) => colorOf(ctx.inv.get(e.inv) || { id: keyOf(e), color: e.color });
function chip(entry, ctx) {
  const item = ctx.inv.get(entry.inv);
  return tint(h('span', { class: 'chip' }, item ? ctx.label(item) : entry.name || 'Removed item'), entryColor(entry, ctx));
}

// ---- week / month -------------------------------------------------------------

export async function plannerPage({ query }) {
  const view = query.view === 'month' ? 'month' : 'week';
  const anchor = isDate(query.date) ? parseISO(query.date) : new Date();
  const ctx = await load();
  const today = todayISO();
  const link = (v, d) => `#/planner?view=${v}&date=${toISO(d)}`;
  const used = new Map();
  const day = (iso, count = true) => {
    const d = ctx.days.get(iso);
    if (d && count) for (const e of [...(d.am || []), ...(d.pm || [])]) {
      const k = e.inv || `custom:${(e.name || '').toLowerCase()}`;
      used.set(k, { e, n: (used.get(k)?.n || 0) + 1 });
    }
    return d;
  };

  let title, prev, next, grid;
  if (view === 'week') {
    const start = mondayOf(anchor), end = addDays(start, 6);
    title = `${start.getDate()} ${MONTHS[start.getMonth()].slice(0, 3)} – ${end.getDate()} ${MONTHS[end.getMonth()].slice(0, 3)} ${end.getFullYear()}`;
    prev = link('week', addDays(start, -7));
    next = link('week', addDays(start, 7));
    grid = h('ol', { class: 'week' }, DAYS.map((name, i) => {
      const d = addDays(start, i), iso = toISO(d), doc = day(iso);
      const slots = ['am', 'pm'].filter((s) => doc?.[s]?.length);
      const react = [(doc?.reactions || []).join(', '), doc?.note].filter(Boolean).join(' / ');
      return h('li', null, h('a', { class: 'week__row' + (iso === today ? ' is-today' : ''), href: `#/planner/day/${iso}` },
        h('span', { class: 'week__date' }, h('span', { class: 'label' }, name), h('span', { class: 'week__num' }, pad2(d.getDate()))),
        h('span', { class: 'week__main' },
          slots.length
            ? slots.map((s) => h('span', { class: 'week__slot' }, h('span', { class: 'week__slotname' }, s.toUpperCase()), doc[s].map((e) => chip(e, ctx))))
            : h('span', { class: 'week__empty' }, 'Nothing logged'),
          react && h('span', { class: 'week__react' }, react))));
    }));
  } else {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const daysIn = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const lead = (first.getDay() + 6) % 7;
    title = `${MONTHS[first.getMonth()]} ${first.getFullYear()}`;
    prev = link('month', new Date(first.getFullYear(), first.getMonth() - 1, 1));
    next = link('month', new Date(first.getFullYear(), first.getMonth() + 1, 1));
    const start = addDays(first, -lead);
    const cells = [];
    for (let i = 0; i < Math.ceil((lead + daysIn) / 7) * 7; i++) {
      const d = addDays(start, i), iso = toISO(d), inMonth = d.getMonth() === first.getMonth();
      const doc = day(iso, inMonth);
      const entries = [...(doc?.am || []), ...(doc?.pm || [])];
      cells.push(h('a', { class: 'mcell' + (inMonth ? '' : ' is-out') + (iso === today ? ' is-today' : ''), href: `#/planner/day/${iso}`, 'aria-label': fmtDate(iso) },
        h('span', { class: 'mcell__num' }, String(d.getDate())),
        entries.slice(0, 4).map((e) => tint(h('span', { class: 'mcell__bar' }), entryColor(e, ctx))),
        entries.length > 4 && h('span', { class: 'mcell__more' }, `+${entries.length - 4}`),
        (doc?.reactions?.length || doc?.note) && h('span', { class: 'mcell__react', title: 'Reaction noted' })));
    }
    grid = h('div', { class: 'month' }, DAYS.map((d) => h('span', { class: 'month__head' }, d.slice(0, 1))), cells);
  }

  const legend = used.size && h('div', { class: 'legend' }, sectionLabel(`Used this ${view}`),
    h('ul', { class: 'legend__list' }, [...used.values()].sort((a, b) => b.n - a.n).map(({ e, n }) => h('li', null,
      chip(e, ctx), h('span', { class: 'legend__n' }, `${n} ${n === 1 ? 'time' : 'times'}`)))));

  return {
    crumbs: [HOME, { label: 'Planner' }],
    node: spread({
      no: '06', title: 'Planner',
      actions: [act('Log today +', `#/planner/day/${today}`)],
    }, h('div', null,
      filters([{ id: 'week', name: 'Week', href: link('week', anchor) }, { id: 'month', name: 'Month', href: link('month', anchor) }], view, { label: 'View' }),
      h('div', { class: 'cal-nav' },
        h('a', { class: 'pager__arrow pager__arrow--prev', href: prev, 'aria-label': `Previous ${view}` }),
        h('span', { class: 'cal-nav__title' }, title),
        h('a', { class: 'pager__arrow pager__arrow--next', href: next, 'aria-label': `Next ${view}` })),
      grid,
      h('p', { class: 'cal-today' }, act('Back to today', link(view, new Date()), { quiet: true })),
      legend)),
  };
}

// ---- one day ------------------------------------------------------------------

export async function plannerDay({ params }) {
  if (!isDate(params.date)) return { redirect: 'planner' };
  const iso = params.date, date = parseISO(iso);
  const ctx = await load();
  const existing = ctx.days.get(iso);
  const state = { am: [...(existing?.am || [])], pm: [...(existing?.pm || [])], reactions: new Set(existing?.reactions || []) };
  const colors = new Map();
  const colourFor = (e) => colors.get(keyOf(e)) || entryColor(e, ctx);
  let slot = 'am';

  const lists = { am: h('ul', { class: 'plan-list' }), pm: h('ul', { class: 'plan-list' }) };
  function drawList(s) {
    lists[s].replaceChildren(...(state[s].length ? state[s].map((e, i) => {
      const item = ctx.inv.get(e.inv);
      const name = item ? ctx.label(item) : e.name || 'Removed item';
      const palette = h('div', { class: 'palette', hidden: true }, PLAN_COLORS.map((c) => tint(h('button', {
        class: 'swatch', type: 'button', 'aria-label': c.name, 'aria-pressed': String(colourFor(e) === c.hex),
        onclick: () => { colors.set(keyOf(e), c.hex); drawList('am'); drawList('pm'); },
      }), c.hex)));
      return h('li', { class: 'plan-item' },
        tint(h('button', { class: 'swatch', type: 'button', 'aria-label': `Change colour of ${name}`, onclick: () => { palette.hidden = !palette.hidden; } }), colourFor(e)),
        h('span', { class: 'plan-item__name' }, name),
        h('button', { class: 'act act--quiet', type: 'button', onclick: () => { state[s].splice(i, 1); drawList(s); drawResults(); } }, 'Remove'),
        palette);
    }) : [h('li', { class: 'sheet__empty' }, 'Nothing added.')]));
  }

  const active = ctx.inventory.filter((i) => !i.archived)
    .map((i) => ({ id: i.id, name: ctx.label(i), shade: inventoryView(i, ctx.byId).shade }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const search = input({ type: 'search', placeholder: 'Search inventory, or type a product…', 'aria-label': 'Search inventory', autocapitalize: 'off', enterkeyhint: 'done' });
  const results = h('ul', { class: 'plan-results' });
  let hits = [];
  const done = () => { search.value = ''; drawList(slot); drawResults(); };
  const addHit = (a) => { state[slot].push({ inv: a.id, name: a.name }); done(); };
  const addCustom = (name) => { state[slot].push({ cid: uid(), name }); done(); };
  // Nothing is listed until you type: then matching inventory items, plus the
  // typed text itself for anything that is not in the inventory.
  function drawResults() {
    const typed = search.value.trim();
    const q = typed.toLowerCase();
    const taken = new Set(state[slot].map((e) => e.inv).filter(Boolean));
    hits = q ? active.filter((a) => !taken.has(a.id) && `${a.name} ${a.shade}`.toLowerCase().includes(q)).slice(0, 8) : [];
    results.replaceChildren(...hits.map((a) => h('li', null, h('button', { class: 'plan-result', type: 'button', onclick: () => addHit(a) },
      tint(h('span', { class: 'swatch swatch--small' }), colourFor({ inv: a.id })), h('span', null, a.name), a.shade && h('span', { class: 'plan-result__shade' }, a.shade)))),
    typed ? h('li', null, h('button', { class: 'plan-result plan-result--custom', type: 'button', onclick: () => addCustom(typed) },
      h('span', { class: 'plan-result__plus', 'aria-hidden': 'true' }, '+'), h('span', null, `Add “${typed}”`), h('span', { class: 'plan-result__shade' }, 'not in inventory'))) : null);
  }
  search.addEventListener('input', drawResults);
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const typed = search.value.trim();
    if (!typed) return;
    hits[0] ? addHit(hits[0]) : addCustom(typed);
  });

  const slotGroup = h('div', { class: 'status status--loose', role: 'group', 'aria-label': 'Add to' }, ['am', 'pm'].map((s) => h('button', {
    class: 'status__opt', type: 'button', 'aria-pressed': String(slot === s),
    onclick: (ev) => { slot = s; slotGroup.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === ev.currentTarget))); drawResults(); },
  }, s === 'am' ? 'Add to morning' : 'Add to evening')));

  const reactGroup = h('div', { class: 'status status--loose', role: 'group', 'aria-label': 'Reactions' }, PLAN_REACTIONS.map((r) => h('button', {
    class: 'status__opt', type: 'button', 'aria-pressed': String(state.reactions.has(r)),
    onclick: (ev) => { state.reactions.has(r) ? state.reactions.delete(r) : state.reactions.add(r); ev.currentTarget.setAttribute('aria-pressed', String(state.reactions.has(r))); },
  }, r)));
  const note = textarea({ value: existing?.note || '', placeholder: 'How did your skin and body feel? Anything new?' });

  drawList('am'); drawList('pm'); drawResults();
  const back = `#/planner?view=week&date=${iso}`;

  const form = h('form', { class: 'form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    for (const s of ['am', 'pm']) state[s] = state[s].map((e) => (e.cid && colors.has(e.cid) ? { ...e, color: colors.get(e.cid) } : e));
    const doc = { id: iso, am: state.am, pm: state.pm, reactions: PLAN_REACTIONS.filter((r) => state.reactions.has(r)), note: note.value.trim(), updatedAt: Date.now() };
    if (!doc.am.length && !doc.pm.length && !doc.reactions.length && !doc.note) await db.remove('plan', iso);
    else await db.put('plan', doc);
    const recoloured = [...colors].filter(([id]) => ctx.inv.has(id)).map(([id, color]) => ({ ...ctx.inv.get(id), color, updatedAt: Date.now() }));
    if (recoloured.length) await db.putMany('inventory', recoloured);
    toast('Saved');
    navigate(back.slice(2), { replace: true });
  } },
    h('div', { class: 'form__section' }, h('p', { class: 'label' }, 'Morning'), lists.am),
    h('div', { class: 'form__section' }, h('p', { class: 'label' }, 'Evening'), lists.pm),
    h('div', { class: 'form__section' }, h('p', { class: 'label' }, 'Add from inventory'), slotGroup, h('div', { class: 'field' }, search), results),
    h('div', { class: 'form__section' }, h('p', { class: 'label' }, 'Skin & body reactions'), reactGroup, field('Notes', note)),
    formActions({ submit: 'Save', cancelHref: back }));

  return {
    crumbs: [HOME, PLANNER, { label: `${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}` }],
    node: spread({ kicker: `Planner, ${date.getFullYear()}`, title: `${DAYS[(date.getDay() + 6) % 7]} ${date.getDate()} ${MONTHS[date.getMonth()]}` }, form),
  };
}
