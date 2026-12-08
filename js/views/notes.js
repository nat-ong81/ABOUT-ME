// Notes, under Reminders: reference notes with free text and, optionally,
// one table. Stored in the 'notes' store:
//   { id, title, text, table: { columns: [], rows: [[]] } | null, order }

import { h } from '../ui/dom.js';
import { db, prefs } from '../storage/index.js';
import { navigate } from '../router.js';
import { spread, act, button, filters, empty, field, input, textarea, formActions, formError, confirmDialog, toast } from '../ui/components.js';
import { uid } from '../util.js';

const HOME = { label: 'Home', href: '#/' };
const REMINDERS = { label: 'Reminders', href: '#/reminders' };
const NOTES = { label: 'Notes', href: '#/reminders/notes' };

// Added once, with a fixed id so importing a backup never duplicates it.
const STARTER = {
  id: 'note-skincare-actives',
  title: 'Skincare actives',
  text: 'Which active to reach for, and what to look for on the label.',
  table: {
    columns: ['Type', 'Skin type', 'Function', 'Look for'],
    rows: [
      ['Ceramides', 'dry, tight skin', 'Refill the "mortar" between skin cells that keeps water in.', 'ceramide moisturiser'],
      ['Niacinamide', 'oily skin & big pores', 'May help reduce oil, calm redness and strengthen your skin barrier.', '5-10%, every day'],
      ['Salicylic acid', 'blackheads & clogged pores', 'Oil-soluble, so it gets inside pores and dissolves what\'s clogging them.', '0.5-2% in a leave-on product'],
      ['Azelaic acid', 'acne marks & sensitive skin', 'Fights breakouts and fades the marks they leave behind.', '10-20%. Gentle on sensitive skin.'],
      ['Tranexamic acid', 'dark spots & melasma', 'Blocks the signal between UV and your pigment cells.', '2-5%. Safe for all skin tones.'],
      ['Retinoid', 'fine lines & wrinkles', 'Boosts collagen and speeds up skin renewal.', 'Night only. Start 2-3 nights a week.'],
      ['Vitamin C', 'dull, uneven skin', 'Brightens skin and helps protect against UV damage.', '10-20%, in the morning under SPF'],
      ['Benzoyl peroxide', 'red, angry pimples', 'Kills acne bacteria, and they can\'t become resistant to it.', '2.5-5%. It bleaches fabric.'],
    ],
  },
  order: 0,
};

async function ensureStarter() {
  if (prefs.get('notesSeeded')) return;
  prefs.set('notesSeeded', true);
  if (!(await db.get('notes', STARTER.id))) await db.put('notes', { ...STARTER, createdAt: Date.now(), updatedAt: Date.now() });
}

const tabs = () => filters([
  { id: 'upcoming', name: 'Upcoming', href: '#/reminders' },
  { id: 'overdue', name: 'Overdue', href: '#/reminders?show=overdue' },
  { id: 'all', name: 'All', href: '#/reminders?show=all' },
  { id: 'notes', name: 'Notes', href: '#/reminders/notes' },
], 'notes', { label: 'Show' });

// A real table on wide screens; on a phone each row becomes a small card.
export function noteTable(t) {
  if (!t?.columns?.length) return null;
  return h('div', { class: 'ntable-wrap' }, h('table', { class: 'ntable' },
    h('thead', null, h('tr', null, t.columns.map((c) => h('th', { scope: 'col' }, c)))),
    h('tbody', null, t.rows.map((r) => h('tr', null, t.columns.map((c, i) => h('td', { 'data-label': c }, r[i] || '')))))));
}

export async function notesList() {
  await ensureStarter();
  const notes = (await db.all('notes')).sort((a, b) => (a.order ?? 1e15) - (b.order ?? 1e15) || (b.updatedAt || 0) - (a.updatedAt || 0));
  return {
    crumbs: [HOME, REMINDERS, { label: 'Notes' }],
    node: spread({ kicker: 'Reminders', title: 'Notes', lede: 'Advice and tips to keep for reference.', actions: [act('Add +', '#/reminders/notes/new')] },
      h('div', null, tabs(), notes.length
        ? h('ul', { class: 'lines' }, notes.map((n) => h('li', null, h('a', { class: 'lines__row', href: `#/reminders/notes/${n.id}` },
          h('span', { class: 'lines__title' }, n.title),
          h('span', { class: 'lines__sub' }, (n.text || '').split('\n')[0] || (n.table ? `Table, ${n.table.rows.length} rows` : ''))))))
        : empty('No notes yet.', act('Add a note', '#/reminders/notes/new')))),
  };
}

export async function noteDetail({ params }) {
  const n = await db.get('notes', params.id);
  if (!n) return { redirect: 'reminders/notes' };
  async function del() {
    if (!(await confirmDialog({ title: 'Delete this note?', body: 'This cannot be undone.' }))) return;
    await db.remove('notes', n.id);
    toast('Note deleted');
    navigate('reminders/notes', { replace: true });
  }
  return {
    crumbs: [HOME, REMINDERS, NOTES, { label: n.title }],
    node: spread({ kicker: 'Notes', title: n.title, actions: [act('Edit', `#/reminders/notes/${n.id}/edit`), act('Delete', del, { quiet: true })] },
      h('div', null, n.text && h('p', { class: 'prose note__text' }, n.text), noteTable(n.table)), { wide: true }),
  };
}

export async function noteForm({ params }) {
  const editing = params.id ? await db.get('notes', params.id) : null;
  if (params.id && !editing) return { redirect: 'reminders/notes' };
  const title = input({ value: editing?.title || '', maxLength: 120, placeholder: 'Morning routine, skincare actives…' });
  const text = textarea({ value: editing?.text || '', placeholder: 'Advice, tips, things to remember…' });
  let table = editing?.table ? { columns: [...editing.table.columns], rows: editing.table.rows.map((r) => [...r]) } : null;
  const box = h('div', { class: 'tedit' });

  // Copy what is typed into `table` before redrawing the editor.
  function read() {
    if (!table) return;
    box.querySelectorAll('[data-col]').forEach((el) => { table.columns[+el.dataset.col] = el.value; });
    box.querySelectorAll('[data-cell]').forEach((el) => { const [r, c] = el.dataset.cell.split(':').map(Number); table.rows[r][c] = el.value; });
  }
  const edit = (fn) => () => { read(); fn(); draw(); };
  function draw() {
    if (!table) {
      box.replaceChildren(button('Add a table +', { onclick: () => { table = { columns: ['Column 1', 'Column 2'], rows: [['', '']] }; draw(); } }));
      return;
    }
    box.replaceChildren(
      h('p', { class: 'label' }, 'Table columns'),
      h('div', { class: 'tedit__cols' }, table.columns.map((c, i) => h('div', { class: 'tedit__col' },
        input({ value: c, 'aria-label': `Column ${i + 1} name`, dataset: { col: i } }),
        table.columns.length > 1 && h('button', { class: 'act act--quiet', type: 'button', onclick: edit(() => { table.columns.splice(i, 1); table.rows.forEach((r) => r.splice(i, 1)); }) }, 'Remove')))),
      h('div', { class: 'inline-actions' }, h('button', { class: 'act', type: 'button', onclick: edit(() => { table.columns.push(`Column ${table.columns.length + 1}`); table.rows.forEach((r) => r.push('')); }) }, 'Add column +')),
      h('p', { class: 'label' }, 'Table rows'),
      h('ol', { class: 'tedit__rows' }, table.rows.map((row, r) => h('li', { class: 'tedit__row' },
        table.columns.map((c, ci) => h('label', { class: 'tedit__cell' },
          h('span', { class: 'tedit__cname' }, c || `Column ${ci + 1}`),
          textarea({ rows: 1, value: row[ci] || '', dataset: { cell: `${r}:${ci}` } }))),
        h('div', { class: 'inline-actions' },
          r > 0 && h('button', { class: 'act act--quiet', type: 'button', onclick: edit(() => { [table.rows[r - 1], table.rows[r]] = [table.rows[r], table.rows[r - 1]]; }) }, 'Move up'),
          h('button', { class: 'act act--quiet', type: 'button', onclick: edit(() => { table.rows.splice(r, 1); }) }, 'Remove row'))))),
      h('div', { class: 'inline-actions' },
        h('button', { class: 'act', type: 'button', onclick: edit(() => { table.rows.push(table.columns.map(() => '')); }) }, 'Add row +'),
        h('button', { class: 'act act--quiet', type: 'button', onclick: async () => { if (await confirmDialog({ title: 'Remove this table?', confirm: 'Remove' })) { table = null; draw(); } } }, 'Remove table')));
  }
  draw();

  const back = editing ? `#/reminders/notes/${editing.id}` : '#/reminders/notes';
  const form = h('form', { class: 'form', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    read();
    if (!title.value.trim()) return formError(form, 'Give the note a title.');
    const now = Date.now();
    const clean = table && {
      columns: table.columns.map((c, i) => c.trim() || `Column ${i + 1}`),
      rows: table.rows.map((r) => r.map((v) => (v || '').trim())).filter((r) => r.some(Boolean)),
    };
    const note = { id: editing?.id || uid(), title: title.value.trim(), text: text.value.trim(), table: clean || null, order: editing?.order ?? now, createdAt: editing?.createdAt || now, updatedAt: now };
    await db.put('notes', note);
    toast('Note saved');
    navigate(`reminders/notes/${note.id}`, { replace: true });
  } },
    field('Title', title),
    field('Text', text),
    h('div', { class: 'form__section' }, box),
    formActions({ submit: editing ? 'Save changes' : 'Save note', cancelHref: back }));

  return {
    crumbs: [HOME, REMINDERS, NOTES, { label: editing ? 'Edit' : 'New note' }],
    node: spread({ kicker: 'Notes', title: editing ? 'Edit note' : 'New note' }, form),
  };
}
