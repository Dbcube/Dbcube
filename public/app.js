'use strict';
/* Dbcube Studio — SPA (vanilla JS, sin build). */

const api = {
  async req(method, url, body) {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const txt = await r.text();
    let data; try { data = txt ? JSON.parse(txt) : null; } catch { data = txt; }
    if (!r.ok) throw new Error((data && data.error) || r.statusText);
    return data;
  },
  get(u) { return this.req('GET', u); },
  post(u, b) { return this.req('POST', u, b); },
  patch(u, b) { return this.req('PATCH', u, b); },
  del(u, b) { return this.req('DELETE', u, b); },
};

const state = {
  databases: [], db: null, dbType: null,
  section: 'tables',            // tables | schema | triggers | migrations
  tables: [], tableFilter: '',
  table: null, def: null, tab: 'data', // data | definition
  rows: [], total: null, limit: 50, offset: 0, orderBy: null, dir: 'ASC',
  defCache: {},                 // table -> def (para labels de FK)
};

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = (s, r = document) => r.querySelector(s);

function toast(title, msg, kind = 'ok') {
  const root = $('#toast-root');
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.innerHTML = `<div class="t">${esc(title)}</div>${msg ? `<div class="m">${esc(msg)}</div>` : ''}`;
  root.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 300); }, 3200);
}

// ── carga ──────────────────────────────────────────────────────────────────
async function boot() {
  try {
    state.databases = await api.get('/api/databases');
    if (!state.databases.length) return renderFatal('No hay bases de datos en dbcube.config.js');
    state.db = state.databases[0].name; state.dbType = state.databases[0].type;
    renderApp();
    await loadTables();
  } catch (e) { renderFatal(e.message); }
}

async function selectDb(name) {
  const d = state.databases.find(x => x.name === name);
  state.db = name; state.dbType = d ? d.type : null;
  state.table = null; state.def = null; state.defCache = {}; state.section = 'tables';
  renderApp(); await loadTables();
}

async function loadTables() {
  try {
    state.tables = await api.get(`/api/db/${enc(state.db)}/tables`);
    for (const t of state.tables) state.defCache[t.name] = t;
    if (!state.table && state.tables.length && state.section === 'tables') { state.table = state.tables[0].name; }
    renderApp();
    if (state.table && state.section === 'tables') await selectTable(state.table);
  } catch (e) { toast('Error cargando tablas', e.message, 'err'); }
}

async function selectTable(name) {
  state.table = name; state.tab = 'data'; state.offset = 0; state.orderBy = null; state.filters = [];
  state.def = state.defCache[name] || await api.get(`/api/db/${enc(state.db)}/tables/${enc(name)}`);
  state.defCache[name] = state.def;
  renderApp();
  await loadRows();
}

async function loadRows(retry = true) {
  const main = $('#view'); if (main) main.innerHTML = `<div class="center"><div class="spinner"></div></div>`;
  try {
    const q = new URLSearchParams({ limit: state.limit, offset: state.offset });
    if (state.orderBy) { q.set('orderBy', state.orderBy); q.set('dir', state.dir); }
    const res = await api.get(`/api/db/${enc(state.db)}/tables/${enc(state.table)}/rows?${q}`);
    state.rows = res.rows || []; state.total = res.total;
    renderMain();
  } catch (e) {
    if (retry) { await new Promise(r => setTimeout(r, 450)); return loadRows(false); } // conexión fría: 1 reintento
    renderMain(); toast('Error cargando filas', e.message, 'err');
  }
}

const enc = encodeURIComponent;

// ── render principal ─────────────────────────────────────────────────────────
function renderFatal(msg) {
  $('#app').innerHTML = `<div class="empty" style="height:100vh"><div class="big">🧊</div>
    <div><b>Dbcube Studio</b></div><div style="max-width:520px">${esc(msg)}</div>
    <div style="color:var(--muted-2)">Corre <code>npx dbcube studio</code> dentro de un proyecto con <code>dbcube.config.js</code>.</div></div>`;
}

function renderApp() {
  const app = $('#app');
  app.innerHTML = `
    <div class="topbar">
      <div class="brand">${LOGO}<span>Dbcube</span><small>Studio</small></div>
      <div class="db-select">
        <label>Database</label>
        <select id="dbPicker">${state.databases.map(d => `<option value="${esc(d.name)}" ${d.name === state.db ? 'selected' : ''}>${esc(d.name)} · ${esc(d.type)}</option>`).join('')}</select>
      </div>
      <div class="spacer"></div>
      <a href="https://dbcube.dev" target="_blank" class="btn ghost sm">Docs ↗</a>
    </div>
    <div class="sidebar">
      <div class="nav">
        ${navItem('tables', '▦', 'Tables')}
        ${navItem('query', '‹›', 'SQL / Query')}
        ${navItem('schema', '◈', 'Schema Visualizer')}
        ${navItem('triggers', '⚡', 'Triggers')}
        ${navItem('migrations', '⇄', 'Migrations')}
      </div>
      ${state.section === 'tables' ? `
        <div class="tables-head"><span>Tables · ${state.tables.length}</span></div>
        <button class="btn-newtable" id="newTableBtn"><span>＋</span> New table</button>
        <div class="tables-search"><input id="tableSearch" placeholder="Search tables…" value="${esc(state.tableFilter)}" /></div>
        <div class="table-list" id="tableList">${renderTableList()}</div>` : ''}
    </div>
    <div class="main" id="main"></div>`;

  $('#dbPicker').addEventListener('change', (e) => selectDb(e.target.value));
  app.querySelectorAll('[data-nav]').forEach(n => n.addEventListener('click', () => { state.section = n.dataset.nav; renderApp(); renderMain(); if (state.section === 'tables' && state.table) selectTable(state.table); }));
  const ts = $('#tableSearch'); if (ts) ts.addEventListener('input', (e) => { state.tableFilter = e.target.value; $('#tableList').innerHTML = renderTableList(); bindTableList(); });
  const nt = $('#newTableBtn'); if (nt) nt.addEventListener('click', openNewTableModal);
  bindTableList();
  renderMain();
}

const navItem = (id, ic, label) => `<div class="nav-item ${state.section === id ? 'active' : ''}" data-nav="${id}"><span class="ic">${ic}</span>${label}</div>`;

function renderTableList() {
  const list = state.tables.filter(t => t.name.toLowerCase().includes(state.tableFilter.toLowerCase()));
  if (!list.length) return `<div style="padding:12px;color:var(--muted-2)">No tables</div>`;
  return list.map(t => `<div class="table-item ${t.name === state.table ? 'active' : ''}" data-table="${esc(t.name)}"><span class="dot">●</span>${esc(t.name)}<span class="count">${t.columns.length}c</span></div>`).join('');
}
function bindTableList() {
  document.querySelectorAll('[data-table]').forEach(n => n.addEventListener('click', () => selectTable(n.dataset.table)));
}

function renderMain() {
  const main = $('#main'); if (!main) return;
  if (state.section === 'query') return renderQuery(main);
  if (state.section === 'schema') return renderSchema(main);
  if (state.section === 'triggers') return renderTriggers(main);
  if (state.section === 'migrations') return renderMigrations(main);
  // tables
  if (!state.table) { main.innerHTML = `<div class="empty"><div class="big">▦</div><div>Select a table to begin</div></div>`; return; }
  main.innerHTML = `
    <div class="toolbar">
      <div class="title">${esc(state.table)}</div>
      <div class="tabs">
        <div class="tab ${state.tab === 'data' ? 'active' : ''}" data-tab="data">Data</div>
        <div class="tab ${state.tab === 'definition' ? 'active' : ''}" data-tab="definition">Definition</div>
      </div>
      <div class="spacer"></div>
      ${state.tab === 'data' ? `<button class="btn ghost sm" id="refreshBtn">↻ Refresh</button><button class="btn primary sm" id="insertBtn">+ Insert row</button>` : `<button class="btn danger sm" id="dropTableBtn">Drop table</button><button class="btn primary sm" id="addColBtn">+ Add column</button>`}
    </div>
    <div class="content" id="view"></div>
    ${state.tab === 'data' ? renderPager() : ''}`;
  main.querySelectorAll('[data-tab]').forEach(t => t.addEventListener('click', () => { state.tab = t.dataset.tab; renderMain(); if (state.tab === 'data') renderDataView(); }));
  if (state.tab === 'data') {
    $('#refreshBtn').addEventListener('click', loadRows);
    $('#insertBtn').addEventListener('click', () => openRowModal('insert'));
    bindPager();
    renderDataView();
  } else {
    const ac = $('#addColBtn'); if (ac) ac.onclick = () => openColumnModal('add', null);
    const dt = $('#dropTableBtn'); if (dt) dt.onclick = () => dropTableCmd();
    renderDefinition($('#view'));
  }
}

// ── vista de datos (grid) ────────────────────────────────────────────────────
function isFk(col) { return state.def.fks && state.def.fks[col]; }
function colType(name) { const c = state.def.columns.find(c => c.name === name); return c ? c.dataType : ''; }

function fmtCell(v, colName) {
  if (v === null || v === undefined) return `<span class="cell-null">NULL</span>`;
  if (isFk(colName)) return `<button class="fk-chip" data-fkcol="${esc(colName)}" data-fkval="${esc(v)}" title="View referenced row">{ }<span class="fk-id">${esc(shorten(v, 16))}</span></button>`;
  if (typeof v === 'boolean') return `<span class="cell-bool">${v}</span>`;
  if (typeof v === 'object') return `<span class="cell-json">${esc(shorten(JSON.stringify(v)))}</span>`;
  return esc(shorten(v));
}
const shorten = (s, n = 60) => { s = String(s); return s.length > n ? s.slice(0, n) + '…' : s; };

function renderDataView() {
  const view = $('#view'); if (!view) return;
  if (!state.def) { view.innerHTML = `<div class="center"><div class="spinner"></div></div>`; return; }
  const cols = state.def.columns;
  if (!state.rows.length) {
    view.innerHTML = `<div class="empty"><div class="big">◍</div><div>No rows yet</div><button class="btn primary sm" id="emptyInsert">+ Insert first row</button></div>`;
    const b = $('#emptyInsert'); if (b) b.addEventListener('click', () => openRowModal('insert'));
    return;
  }
  const head = cols.map(c => `<th data-sort="${esc(c.name)}"><div class="col">
      ${c.isPk ? '<span class="pk-badge">PK</span>' : ''}${isFk(c.name) ? '<span class="fk-badge">FK</span>' : ''}
      <span>${esc(c.name)}</span><span class="type">${esc(c.dataType)}</span>
      ${state.orderBy === c.name ? (state.dir === 'ASC' ? '↑' : '↓') : ''}</div></th>`).join('');
  const body = state.rows.map((row, i) => {
    const cells = cols.map(c => `<td title="${esc(row[c.name])}">${fmtCell(row[c.name], c.name)}</td>`).join('');
    return `<tr data-i="${i}"><td class="sel"><div class="row-actions">
        <button class="icon-btn" data-edit="${i}" title="Edit">✎</button>
        <button class="icon-btn" data-del="${i}" title="Delete">🗑</button>
      </div></td>${cells}</tr>`;
  }).join('');
  view.innerHTML = `<div class="grid-wrap"><table class="grid"><thead><tr><th class="sel"></th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  view.querySelectorAll('[data-sort]').forEach(th => th.addEventListener('click', () => {
    const c = th.dataset.sort;
    if (state.orderBy === c) state.dir = state.dir === 'ASC' ? 'DESC' : 'ASC'; else { state.orderBy = c; state.dir = 'ASC'; }
    loadRows();
  }));
  view.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openRowModal('edit', state.rows[+b.dataset.edit])));
  view.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => deleteRow(state.rows[+b.dataset.del])));
  view.querySelectorAll('.fk-chip').forEach(b => b.addEventListener('click', (e) => { e.stopPropagation(); openRefModal(b.dataset.fkcol, b.dataset.fkval); }));
}

// Ver el JSON de la fila referenciada por una FK (estilo Prisma Studio).
async function openRefModal(colName, value) {
  const fk = state.def.fks && state.def.fks[colName]; if (!fk) return;
  const modal = document.createElement('div'); modal.className = 'overlay';
  modal.innerHTML = `<div class="modal"><header><h3>${esc(fk.table)}.${esc(fk.column)} = ${esc(value)}</h3><button class="icon-btn" id="rClose">✕</button></header>
    <div class="body"><div class="center"><div class="spinner"></div></div></div></div>`;
  $('#modal-root').appendChild(modal);
  const close = () => modal.remove();
  $('#rClose').onclick = close;
  modal.addEventListener('mousedown', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', function onEsc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onEsc); } });
  try {
    const row = await api.get(`/api/db/${enc(state.db)}/ref?table=${enc(fk.table)}&column=${enc(fk.column)}&value=${enc(value)}`);
    const body = modal.querySelector('.body');
    if (!row || row.error) { body.innerHTML = `<div class="empty" style="height:auto;padding:30px">${esc(row && row.error ? row.error : 'No matching row')}</div>`; return; }
    body.innerHTML = `<div class="json-head"><span>Referenced row in <b>${esc(fk.table)}</b></span><button class="btn ghost sm" id="openRef">Open in ${esc(fk.table)} →</button></div><pre class="json">${esc(JSON.stringify(row, null, 2))}</pre>`;
    const or = modal.querySelector('#openRef'); if (or) or.onclick = () => { close(); state.section = 'tables'; renderApp(); selectTable(fk.table); };
  } catch (e) { modal.querySelector('.body').innerHTML = `<div class="empty" style="height:auto;padding:30px">${esc(e.message)}</div>`; }
}

function renderPager() {
  const from = state.offset + 1, to = state.offset + state.rows.length;
  return `<div class="pager">
    <button class="btn sm ghost" id="prevPage" ${state.offset === 0 ? 'disabled' : ''}>← Prev</button>
    <button class="btn sm ghost" id="nextPage" ${state.rows.length < state.limit ? 'disabled' : ''}>Next →</button>
    <span>${state.rows.length ? `${from}–${to}` : '0'}${state.total != null ? ` of ${state.total}` : ''}</span>
    <div class="spacer"></div>
    <label style="color:var(--muted)">Rows</label>
    <select id="pageSize">${[25, 50, 100, 200].map(n => `<option ${n === state.limit ? 'selected' : ''}>${n}</option>`).join('')}</select>
  </div>`;
}
function bindPager() {
  const p = $('#prevPage'), n = $('#nextPage'), s = $('#pageSize');
  if (p) p.addEventListener('click', () => { state.offset = Math.max(0, state.offset - state.limit); loadRows(); });
  if (n) n.addEventListener('click', () => { state.offset += state.limit; loadRows(); });
  if (s) s.addEventListener('change', (e) => { state.limit = +e.target.value; state.offset = 0; loadRows(); });
}

// ── definición ───────────────────────────────────────────────────────────────
function renderDefinition(view) {
  const d = state.def;
  if (!d) { view.innerHTML = `<div class="center"><div class="spinner"></div></div>`; return; }
  const rows = d.columns.map((c, i) => {
    const fk = d.fks && d.fks[c.name];
    return `<tr>
      <td><b>${esc(c.name)}</b></td>
      <td><span class="chip type">${esc(c.dataType)}${c.length ? `(${esc(c.length)})` : ''}</span></td>
      <td>${c.isPk ? '<span class="chip pk">PRIMARY</span> ' : ''}${c.autoinc ? '<span class="chip">auto</span> ' : ''}${fk ? `<span class="chip fk">FK → ${esc(fk.table)}.${esc(fk.column)}</span>` : ''}</td>
      <td>${c.nullable ? '<span class="chip null">nullable</span>' : '<span class="chip">NOT NULL</span>'}</td>
      <td>${c.defaultValue != null ? `<span class="hint">${esc(c.defaultValue)}</span>` : '<span class="chip null">—</span>'}</td>
      <td class="def-actions"><button class="icon-btn" data-editcol="${i}" title="Edit column">✎</button><button class="icon-btn" data-dropcol="${i}" title="Drop column">🗑</button></td>
    </tr>`;
  }).join('');
  view.innerHTML = `<div class="pad">
    <div style="margin-bottom:14px;color:var(--muted)">Primary key: ${d.pk && d.pk.length ? d.pk.map(p => `<span class="chip pk">${esc(p)}</span>`).join(' ') : '<span class="chip null">none</span>'}</div>
    <table class="def-table"><thead><tr><th>Column</th><th>Type</th><th>Constraints</th><th>Nullable</th><th>Default</th><th></th></tr></thead><tbody>${rows}</tbody></table>
  </div>`;
  view.querySelectorAll('[data-editcol]').forEach(b => b.onclick = () => openColumnModal('edit', d.columns[+b.dataset.editcol]));
  view.querySelectorAll('[data-dropcol]').forEach(b => b.onclick = () => dropColumnCmd(d.columns[+b.dataset.dropcol]));
}

// ── modal insertar/editar ────────────────────────────────────────────────────
async function openRowModal(mode, row) {
  const d = state.def;
  // En INSERT se ocultan los campos auto-generados: autoincrement, uuid (Dbcube
  // los genera solo), _id de Mongo, y columnas con default generador.
  const isAuto = (c) => c.autoinc
    || c.name === 'uuid' || c.name === '_id'
    || (/uuid|objectid/.test(c.dataType) && (c.isPk || c.defaultValue != null))
    || /nextval|gen_random_uuid|uuid_generate|newid\s*\(/i.test(String(c.defaultValue || ''));
  const editable = d.columns.filter(c => !(mode === 'insert' && isAuto(c)));
  // Metadatos de cada FK + etiqueta del valor actual (resolución puntual, sin
  // traer toda la tabla referenciada — puede tener decenas de miles de filas).
  const fkMeta = {};
  await Promise.all(editable.filter(c => isFk(c.name)).map(async c => {
    const fk = d.fks[c.name];
    const refDef = state.defCache[fk.table] || await api.get(`/api/db/${enc(state.db)}/tables/${enc(fk.table)}`).catch(() => null);
    if (refDef) state.defCache[fk.table] = refDef;
    const labelCol = pickLabelColumn(refDef, fk.column);
    let curValue = row && row[c.name] != null ? row[c.name] : '';
    let curLabel = curValue;
    if (curValue !== '') {
      const res = await api.get(`/api/db/${enc(state.db)}/fk-options?table=${enc(fk.table)}&column=${enc(fk.column)}&label=${enc(labelCol)}&value=${enc(curValue)}`).catch(() => []);
      if (res && res[0]) curLabel = res[0].label;
    }
    fkMeta[c.name] = { table: fk.table, column: fk.column, labelCol, curValue, curLabel };
  }));

  const fields = editable.map(c => {
    const val = row ? row[c.name] : '';
    const isNull = row ? row[c.name] === null : false;
    const id = 'f_' + c.name;
    const fk = isFk(c.name);
    const numeric = /int|serial|decimal|float|double|numeric/.test(c.dataType);
    let input;
    if (fk) {
      const meta = fkMeta[c.name] || {};
      input = `<div class="ac ctl" data-fk-table="${esc(meta.table)}" data-fk-column="${esc(meta.column)}" data-fk-label="${esc(meta.labelCol)}">
        <input type="hidden" class="ac-value" data-col="${esc(c.name)}" value="${esc(meta.curValue == null ? '' : meta.curValue)}" />
        <input class="ac-search" placeholder="Search ${esc(meta.table)}…" value="${esc(meta.curLabel == null ? '' : meta.curLabel)}" autocomplete="off" />
        <div class="ac-menu"></div>
      </div>`;
    } else if (c.enumValues && c.enumValues.length) {
      input = `<select id="${id}" data-col="${esc(c.name)}" class="ctl">${c.enumValues.map(v => `<option ${v === val ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
    } else if (/bool/.test(c.dataType)) {
      input = `<select id="${id}" data-col="${esc(c.name)}" class="ctl"><option value="">—</option><option value="true" ${val === true ? 'selected' : ''}>true</option><option value="false" ${val === false ? 'selected' : ''}>false</option></select>`;
    } else if (/json|text/.test(c.dataType)) {
      input = `<textarea id="${id}" data-col="${esc(c.name)}" class="ctl" rows="3" placeholder="${esc(c.dataType)}">${esc(typeof val === 'object' && val ? JSON.stringify(val, null, 2) : (val == null ? '' : val))}</textarea>`;
    } else {
      input = `<input id="${id}" data-col="${esc(c.name)}" class="ctl" value="${esc(val == null ? '' : val)}" ${numeric ? 'inputmode="numeric"' : ''} autocomplete="off" placeholder="${esc(c.dataType)}" />`;
    }
    return `<div class="field ${isNull ? 'is-null' : ''}">
      <div class="field-head">
        <span class="field-name">${c.isPk ? '<span class="chip pk">PK</span>' : ''}${fk ? '<span class="chip fk">FK</span>' : ''}${esc(c.name)}</span>
        <span class="field-type">${esc(c.dataType)}${c.length ? `(${esc(c.length)})` : ''}</span>
        ${c.nullable ? `<label class="null-toggle"><input type="checkbox" data-null="${esc(c.name)}" ${isNull ? 'checked' : ''}/><span>NULL</span></label>` : ''}
      </div>
      ${input}
    </div>`;
  }).join('');

  const modal = document.createElement('div');
  modal.className = 'overlay';
  modal.innerHTML = `<div class="modal">
    <header><h3>${mode === 'insert' ? 'Insert row' : 'Edit row'} · ${esc(state.table)}</h3><button class="icon-btn" id="mClose">✕</button></header>
    <div class="body">${fields}</div>
    <footer><button class="btn ghost" id="mCancel">Cancel</button><button class="btn primary" id="mSave">${mode === 'insert' ? 'Insert' : 'Save changes'}</button></footer>
  </div>`;
  $('#modal-root').appendChild(modal);
  const close = () => modal.remove();
  $('#mClose').onclick = close; $('#mCancel').onclick = close;
  modal.addEventListener('mousedown', (e) => { if (e.target === modal) close(); });
  $('#mSave').onclick = () => saveRow(mode, row, editable, close);
  // Toggle NULL: atenúa y desactiva el control del campo.
  modal.querySelectorAll('[data-null]').forEach(cb => {
    const apply = () => {
      const field = cb.closest('.field');
      field.classList.toggle('is-null', cb.checked);
      const ctl = field.querySelector('.ctl');
      if (ctl) ctl.disabled = cb.checked;
    };
    cb.addEventListener('change', apply); apply();
  });
  modal.querySelectorAll('.ac').forEach(ac => mountAutocomplete(ac, state.db));
  document.addEventListener('keydown', function onEsc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onEsc); } });
}

// Autocomplete de FK: busca en el servidor (limit 25) mientras escribes; guarda
// el valor real (id) en un input oculto y muestra la etiqueta legible.
function mountAutocomplete(root, db) {
  const table = root.dataset.fkTable, column = root.dataset.fkColumn, label = root.dataset.fkLabel;
  const search = root.querySelector('.ac-search');
  const hidden = root.querySelector('.ac-value');
  const menu = root.querySelector('.ac-menu');
  let timer, items = [], active = -1;

  const close = () => { menu.style.display = 'none'; menu.innerHTML = ''; active = -1; };
  const render = () => {
    menu.innerHTML = items.length
      ? items.map((o, i) => `<div class="ac-item ${i === active ? 'active' : ''}" data-i="${i}"><span>${esc(o.label)}</span><span class="ac-id">${esc(o.value)}</span></div>`).join('')
      : `<div class="ac-empty">No matches</div>`;
    menu.style.display = 'block';
  };
  const query = async (q) => {
    try { items = await api.get(`/api/db/${enc(db)}/fk-options?table=${enc(table)}&column=${enc(column)}&label=${enc(label)}&search=${enc(q)}&limit=25`); }
    catch { items = []; }
    active = items.length ? 0 : -1; render();
  };
  const pick = (o) => { if (!o) return; hidden.value = o.value; search.value = o.label == null ? String(o.value) : String(o.label); close(); };

  search.addEventListener('input', () => { hidden.value = ''; clearTimeout(timer); const q = search.value.trim(); timer = setTimeout(() => query(q), 220); });
  search.addEventListener('focus', () => { clearTimeout(timer); timer = setTimeout(() => query(search.value.trim()), 120); });
  search.addEventListener('blur', () => setTimeout(close, 160));
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(items.length - 1, active + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter') { if (active >= 0) { pick(items[active]); e.preventDefault(); } }
    else if (e.key === 'Escape') { close(); }
  });
  menu.addEventListener('mousedown', (e) => { const it = e.target.closest('.ac-item'); if (it) { e.preventDefault(); pick(items[+it.dataset.i]); } });
}

function pickLabelColumn(def, fallback) {
  if (!def) return fallback;
  const prefer = ['name', 'title', 'label', 'email', 'slug', 'username', 'description'];
  for (const p of prefer) { const c = def.columns.find(c => c.name.toLowerCase() === p); if (c) return c.name; }
  const txt = def.columns.find(c => /char|text/.test(c.dataType) && !c.isPk);
  return txt ? txt.name : fallback;
}

function collectValues(editable) {
  const values = {};
  for (const c of editable) {
    const nullBox = document.querySelector(`[data-null="${cssEsc(c.name)}"]`);
    if (nullBox && nullBox.checked) { values[c.name] = null; continue; }
    const inp = document.querySelector(`[data-col="${cssEsc(c.name)}"]`);
    if (!inp) continue;
    let v = inp.value;
    if (v === '' && isFk(c.name)) { if (c.nullable) values[c.name] = null; continue; }
    if (v === '' && c.nullable) continue; // deja el default
    if (/bool/.test(c.dataType)) v = v === '' ? null : v === 'true';
    else if (/int|serial/.test(c.dataType) && v !== '') v = parseInt(v, 10);
    else if (/decimal|float|double|numeric/.test(c.dataType) && v !== '') v = parseFloat(v);
    else if (/json/.test(c.dataType) && v !== '') { try { v = JSON.parse(v); } catch { /* deja string */ } }
    values[c.name] = v;
  }
  return values;
}
const cssEsc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'));

async function saveRow(mode, row, editable, close) {
  try {
    const values = collectValues(editable);
    if (mode === 'insert') {
      await api.post(`/api/db/${enc(state.db)}/tables/${enc(state.table)}/rows`, { values });
      toast('Row inserted', '', 'ok');
    } else {
      const pk = pkOf(row);
      await api.patch(`/api/db/${enc(state.db)}/tables/${enc(state.table)}/rows`, { pk, values });
      toast('Row updated', '', 'ok');
    }
    close(); await loadRows();
  } catch (e) { toast('Save failed', e.message, 'err'); }
}

function pkOf(row) {
  const pk = {};
  const keys = (state.def.pk && state.def.pk.length) ? state.def.pk : state.def.columns.filter(c => c.isPk).map(c => c.name);
  for (const k of keys) pk[k] = row[k];
  if (!Object.keys(pk).length) throw new Error('La tabla no tiene primary key; no se puede editar/eliminar de forma segura.');
  return pk;
}

async function deleteRow(row) {
  if (!confirm('Delete this row? This cannot be undone.')) return;
  try {
    await api.del(`/api/db/${enc(state.db)}/tables/${enc(state.table)}/rows`, { pk: pkOf(row) });
    toast('Row deleted', '', 'ok'); await loadRows();
  } catch (e) { toast('Delete failed', e.message, 'err'); }
}

// ── schema visualizer ────────────────────────────────────────────────────────
async function renderSchema(main) {
  main.innerHTML = `<div class="toolbar"><div class="title">Schema Visualizer</div><div class="sub">drag tables to rearrange · layout is saved</div><div class="spacer"></div><button class="btn ghost sm" id="resetLayout">Reset layout</button></div><div class="content" id="view"><div class="center"><div class="spinner"></div></div></div>`;
  let data;
  try { data = await api.get(`/api/db/${enc(state.db)}/schema`); } catch (e) { $('#view').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  const view = $('#view');
  const layoutKey = `dbcube-studio:layout:${state.db}`;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(layoutKey) || '{}'); } catch { saved = {}; }

  const wrap = document.createElement('div'); wrap.className = 'schema-wrap';
  wrap.innerHTML = `<svg class="edges" id="edges"></svg>`;
  const perRow = Math.max(1, Math.floor(Math.sqrt(data.tables.length)) + 1);
  data.tables.forEach((t, i) => {
    const s = saved[t.name];
    const x = s ? s.x : 40 + (i % perRow) * 290;
    const y = s ? s.y : 40 + Math.floor(i / perRow) * 340;
    const node = document.createElement('div');
    node.className = 'node'; node.style.left = x + 'px'; node.style.top = y + 'px'; node.dataset.name = t.name;
    node.innerHTML = `<div class="head">${esc(t.name)}</div>` + t.columns.map(c => {
      const fk = t.fks && t.fks[c.name];
      const key = c.isPk ? '🔑' : (fk ? '<span class="kf">↗</span>' : '<span class="dg">◆</span>');
      return `<div class="row ${c.isPk ? 'is-pk' : ''} ${fk ? 'is-fk' : ''}" data-col="${esc(c.name)}"><span class="k">${key}</span><span class="name">${esc(c.name)}</span><span class="t">${esc(c.dataType)}</span></div>`;
    }).join('');
    wrap.appendChild(node);
  });
  view.innerHTML = ''; view.appendChild(wrap);

  const saveLayout = () => {
    const layout = {};
    wrap.querySelectorAll('.node').forEach(n => { layout[n.dataset.name] = { x: n.offsetLeft, y: n.offsetTop }; });
    try { localStorage.setItem(layoutKey, JSON.stringify(layout)); } catch { /* quota */ }
  };
  makeDraggable(wrap, () => drawEdges(wrap, data.edges), saveLayout);
  requestAnimationFrame(() => drawEdges(wrap, data.edges));
  const rl = $('#resetLayout'); if (rl) rl.addEventListener('click', () => { localStorage.removeItem(layoutKey); renderSchema(main); });
}

function drawEdges(wrap, edges) {
  const svg = wrap.querySelector('#edges');
  const nodeOf = (name) => wrap.querySelector(`.node[data-name="${cssEsc(name)}"]`);
  // y del centro de la fila de una columna concreta (para conectar FK ↔ PK exactas)
  const rowY = (node, col) => {
    const r = col && node.querySelector(`.row[data-col="${cssEsc(col)}"]`);
    return node.offsetTop + (r ? r.offsetTop + r.offsetHeight / 2 : 16);
  };
  svg.innerHTML = edges.map(e => {
    const a = nodeOf(e.from), b = nodeOf(e.to); if (!a || !b) return '';
    const ay = rowY(a, e.fromColumn), by = rowY(b, e.toColumn);
    const aL = a.offsetLeft, aR = a.offsetLeft + a.offsetWidth;
    const bL = b.offsetLeft, bR = b.offsetLeft + b.offsetWidth;
    let x1, x2;
    if (bL >= aR - 20) { x1 = aR; x2 = bL; }        // destino a la derecha
    else if (bR <= aL + 20) { x1 = aL; x2 = bR; }   // destino a la izquierda
    else { x1 = aR; x2 = bR; }                        // solapados: por la derecha
    const dx = Math.max(36, Math.abs(x2 - x1) / 2);
    const c1 = x1 + (x1 <= x2 ? dx : -dx);
    const c2 = x2 + (x2 <= x1 ? dx : -dx);
    return `<path class="edge" d="M ${x1} ${ay} C ${c1} ${ay}, ${c2} ${by}, ${x2} ${by}" /><circle cx="${x1}" cy="${ay}" r="3" /><circle cx="${x2}" cy="${by}" r="3" />`;
  }).join('');
}

// Arrastre de nodos; los listeners de move/up viven solo durante el drag (sin fugas).
function makeDraggable(wrap, onMove, onEnd) {
  wrap.addEventListener('mousedown', (e) => {
    const node = e.target.closest('.node'); if (!node) return;
    e.preventDefault();
    const start = { sx: e.clientX, sy: e.clientY, ox: node.offsetLeft, oy: node.offsetTop };
    node.classList.add('dragging');
    const move = (ev) => {
      node.style.left = Math.max(0, start.ox + ev.clientX - start.sx) + 'px';
      node.style.top = Math.max(0, start.oy + ev.clientY - start.sy) + 'px';
      onMove && onMove();
    };
    const up = () => {
      node.classList.remove('dragging');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      onEnd && onEnd();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}

// ── triggers ─────────────────────────────────────────────────────────────────
async function renderTriggers(main) {
  main.innerHTML = `<div class="toolbar"><div class="title">Triggers</div></div><div class="content" id="view"><div class="center"><div class="spinner"></div></div></div>`;
  try {
    const trg = await api.get(`/api/db/${enc(state.db)}/triggers`);
    const list = Array.isArray(trg) ? trg : [];
    if (trg && trg.error) return void ($('#view').innerHTML = `<div class="empty"><div>Triggers unavailable for this engine</div><div style="color:var(--muted-2)">${esc(trg.error)}</div></div>`);
    if (!list.length) return void ($('#view').innerHTML = `<div class="empty"><div class="big">⚡</div><div>No triggers in this database</div></div>`);
    $('#view').innerHTML = `<div class="pad"><div class="card-list">${list.map(t => `
      <div class="card"><h4>⚡ ${esc(t.name)}</h4>
        <div class="meta"><span>table: <b>${esc(t.table)}</b></span>${t.timing ? `<span>${esc(t.timing)} ${esc(t.event)}</span>` : ''}</div>
        ${t.statement ? `<pre>${esc(t.statement)}</pre>` : ''}</div>`).join('')}</div></div>`;
  } catch (e) { $('#view').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

// ── migrations ───────────────────────────────────────────────────────────────
async function renderMigrations(main) {
  main.innerHTML = `<div class="toolbar"><div class="title">Migrations</div><div class="sub">.alter.cube history</div></div><div class="content" id="view"><div class="center"><div class="spinner"></div></div></div>`;
  try {
    const m = await api.get(`/api/db/${enc(state.db)}/migrations`);
    const applied = m.applied || [], files = m.files || [];
    const appliedNames = new Set(applied.map(a => a.file));
    const pending = files.filter(f => !appliedNames.has(f));
    $('#view').innerHTML = `<div class="pad">
      <h3 style="margin:0 0 10px">Applied <span class="chip">${applied.length}</span></h3>
      <div class="card-list">${applied.length ? applied.map(a => `<div class="card"><h4>✓ ${esc(a.file)}</h4><div class="meta"><span>batch ${esc(a.batch)}</span><span>${esc((a.applied_at || '').slice(0, 19).replace('T', ' '))}</span>${a.reverse ? '<span class="chip">reversible</span>' : '<span class="chip null">irreversible</span>'}</div></div>`).join('') : '<div style="color:var(--muted-2)">No migrations applied yet.</div>'}</div>
      <h3 style="margin:20px 0 10px">Pending <span class="chip">${pending.length}</span></h3>
      <div class="card-list">${pending.length ? pending.map(f => `<div class="card"><h4>◷ ${esc(f)}</h4><div class="meta"><span>run: <code>npx dbcube run table:alter</code></span></div></div>`).join('') : '<div style="color:var(--muted-2)">Nothing pending — up to date. ✓</div>'}</div>
    </div>`;
  } catch (e) { $('#view').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

// ══════════════════════ CONSOLA DE QUERIES ══════════════════════
const queryState = { sql: '', saved: [], results: null };

async function renderQuery(main) {
  const isMongo = /mongo/.test(String(state.dbType));
  const ph = isMongo ? '{ "find": "users", "limit": 20 }' : 'SELECT * FROM users LIMIT 50;';
  main.innerHTML = `
    <div class="toolbar">
      <div class="title">Query</div>
      <div class="sub">${isMongo ? 'MongoDB command (JSON)' : 'SQL'} · ${esc(state.db)}</div>
      <div class="spacer"></div>
      <button class="btn ghost sm" id="qSave">＋ Save</button>
      <button class="btn primary sm" id="qRun">▷ Run <span class="kbd">⌘⏎</span></button>
    </div>
    <div class="query-layout">
      <aside class="query-saved">
        <div class="qs-head">SAVED QUERIES</div>
        <div id="qsList" class="qs-list"></div>
      </aside>
      <div class="query-main">
        <textarea id="qEditor" class="q-editor" spellcheck="false" placeholder="${esc(ph)}">${esc(queryState.sql)}</textarea>
        <div class="query-results" id="qResults"><div class="empty"><div class="big">‹›</div><div>Run a query to see the result</div></div></div>
      </div>
    </div>`;
  $('#qRun').onclick = runQuery;
  $('#qSave').onclick = saveCurrentQuery;
  const ed = $('#qEditor');
  ed.addEventListener('input', (e) => { queryState.sql = e.target.value; });
  ed.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runQuery(); } });
  await loadSavedQueries();
  if (queryState.results) renderQueryResults();
}

async function loadSavedQueries() {
  try { queryState.saved = await api.get('/api/queries'); } catch { queryState.saved = []; }
  const el = $('#qsList'); if (!el) return;
  const list = queryState.saved.filter((q) => !q.db || q.db === state.db);
  el.innerHTML = list.length
    ? list.map((q) => `<div class="qs-item" data-id="${esc(q.id)}"><span class="qs-name" title="${esc(q.sql)}">${esc(q.name)}</span><button class="icon-btn qs-del" data-del="${esc(q.id)}" title="Delete">✕</button></div>`).join('')
    : `<div class="qs-empty">No saved queries yet.</div>`;
  el.querySelectorAll('.qs-item').forEach((it) => it.addEventListener('click', (e) => {
    if (e.target.closest('.qs-del')) return;
    const q = queryState.saved.find((x) => x.id === it.dataset.id);
    if (q) { queryState.sql = q.sql; const ed = $('#qEditor'); if (ed) ed.value = q.sql; }
  }));
  el.querySelectorAll('.qs-del').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    try { await api.del('/api/queries/' + enc(b.dataset.del)); toast('Query deleted', '', 'ok'); loadSavedQueries(); }
    catch (err) { toast('Delete failed', err.message, 'err'); }
  }));
}

async function runQuery() {
  const ed = $('#qEditor'); if (!ed) return;
  const sql = ed.value.trim(); if (!sql) return;
  queryState.sql = sql;
  const box = $('#qResults'); box.innerHTML = `<div class="center"><div class="spinner"></div></div>`;
  try {
    queryState.results = await api.post(`/api/db/${enc(state.db)}/query`, { sql });
    renderQueryResults();
  } catch (e) { box.innerHTML = `<div class="q-error">${esc(e.message)}</div>`; }
}

function fmtScalar(v, html) {
  if (v == null) return html ? '<span class="cell-null">NULL</span>' : 'NULL';
  if (typeof v === 'object') { const s = JSON.stringify(v); return html ? esc(shorten(s)) : s; }
  return html ? esc(shorten(String(v))) : String(v);
}
function renderQueryResults() {
  const box = $('#qResults'); if (!box) return;
  const r = queryState.results; if (!r) return;
  if (r.error) { box.innerHTML = `<div class="q-error">✕ ${esc(r.error)}</div>`; return; }
  const rows = r.rows || [], cols = r.columns || [];
  if (!rows.length) { box.innerHTML = `<div class="q-ok">✓ Query executed · 0 rows returned</div>`; return; }
  const head = cols.map((c) => `<th>${esc(c)}</th>`).join('');
  const body = rows.map((row) => `<tr>${cols.map((c) => `<td title="${esc(fmtScalar(row[c]))}">${fmtScalar(row[c], true)}</td>`).join('')}</tr>`).join('');
  box.innerHTML = `<div class="q-count">${rows.length} row${rows.length !== 1 ? 's' : ''}</div><div class="grid-wrap"><table class="grid"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

async function saveCurrentQuery() {
  const ed = $('#qEditor'); const sql = ed ? ed.value.trim() : '';
  if (!sql) return toast('Nothing to save', 'Write a query first', 'err');
  const name = prompt('Save query as:', 'My query');
  if (!name) return;
  try { await api.post('/api/queries', { name, db: state.db, sql }); toast('Query saved', name, 'ok'); loadSavedQueries(); }
  catch (e) { toast('Save failed', e.message, 'err'); }
}

// ══════════════════════ EDITOR DE ESQUEMA ══════════════════════
const CUBE_TYPES = ['int', 'bigint', 'varchar', 'text', 'boolean', 'decimal', 'float', 'double', 'date', 'datetime', 'timestamp', 'enum', 'json', 'uuid'];
const needsLen = (t) => /^(varchar|decimal)$/.test(t);

function colFormRow(c = {}) {
  return `<div class="col-row">
    <input class="cr-name" placeholder="column" value="${esc(c.name || '')}" autocomplete="off" />
    <select class="cr-type">${CUBE_TYPES.map(t => `<option ${t === (c.type || 'varchar') ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <input class="cr-len" placeholder="len" value="${esc(c.length || '')}" />
    <label title="primary key"><input type="checkbox" class="cr-pk" ${c.primary ? 'checked' : ''}/>PK</label>
    <label title="autoincrement"><input type="checkbox" class="cr-ai" ${c.autoincrement ? 'checked' : ''}/>AI</label>
    <label title="not null"><input type="checkbox" class="cr-nn" ${c.notnull ? 'checked' : ''}/>NN</label>
    <label title="unique"><input type="checkbox" class="cr-uq" ${c.unique ? 'checked' : ''}/>UQ</label>
    <input class="cr-def" placeholder="default" value="${esc(c.defaultValue || '')}" />
    <input class="cr-fkt" placeholder="fk→table" value="${esc(c.fkt || '')}" />
    <button class="icon-btn cr-del" title="remove">✕</button>
  </div>`;
}
function collectCols(container) {
  return [...container.querySelectorAll('.col-row')].map(r => {
    const g = (s) => r.querySelector(s);
    const type = g('.cr-type').value;
    const options = [];
    if (g('.cr-pk').checked) options.push('primary');
    if (g('.cr-ai').checked) options.push('autoincrement');
    if (g('.cr-nn').checked) options.push('not null');
    if (g('.cr-uq').checked) options.push('unique');
    const c = { name: g('.cr-name').value.trim(), type, options };
    const len = g('.cr-len').value.trim(); if (len && needsLen(type)) c.length = len;
    const def = g('.cr-def').value.trim(); if (def) c.defaultValue = def;
    const fkt = g('.cr-fkt').value.trim(); if (fkt) c.foreign = { table: fkt, column: 'id' };
    return c;
  }).filter(c => c.name);
}

function schemaShell(title, bodyHtml, saveLabel, wide) {
  const modal = document.createElement('div'); modal.className = 'overlay';
  modal.innerHTML = `<div class="modal${wide ? ' wide' : ''}">
    <header><h3>${title}</h3><button class="icon-btn" data-x>✕</button></header>
    <div class="body">${bodyHtml}</div>
    <footer><button class="btn ghost" data-cancel>Cancel</button><button class="btn primary" data-save>${esc(saveLabel)}</button></footer>
  </div>`;
  $('#modal-root').appendChild(modal);
  const close = () => modal.remove();
  modal.querySelector('[data-x]').onclick = close;
  modal.querySelector('[data-cancel]').onclick = close;
  modal.addEventListener('mousedown', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', function onEsc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onEsc); } });
  return { modal, close };
}

function openNewTableModal() {
  const body = `
    <div class="field"><div class="field-head"><span class="field-name">Table name</span></div><input id="ntName" class="ctl" placeholder="products" autocomplete="off" /></div>
    <div class="cols-head"><span>COLUMNS</span><button class="btn ghost sm" id="addColRow">+ column</button></div>
    <div id="colRows">${colFormRow({ name: 'id', type: 'int', primary: true, autoincrement: true })}${colFormRow({ type: 'varchar' })}</div>`;
  const { modal, close } = schemaShell(`New table · ${esc(state.db)}`, body, 'Create table', true);
  modal.querySelector('#addColRow').onclick = () => modal.querySelector('#colRows').insertAdjacentHTML('beforeend', colFormRow({ type: 'varchar' }));
  modal.querySelector('#colRows').addEventListener('click', (e) => { const d = e.target.closest('.cr-del'); if (d) d.closest('.col-row').remove(); });
  modal.querySelector('[data-save]').onclick = async () => {
    const name = modal.querySelector('#ntName').value.trim();
    if (!/^[A-Za-z_]\w*$/.test(name)) return toast('Invalid table name', '', 'err');
    const columns = collectCols(modal.querySelector('#colRows'));
    if (!columns.length) return toast('Add at least one column', '', 'err');
    try {
      const res = await api.post(`/api/db/${enc(state.db)}/schema/table`, { meta: { name }, columns });
      toast('Table created', res.file || name, 'ok'); close();
      state.defCache = {}; state.section = 'tables'; state.table = name; await loadTables();
    } catch (e) { toast('Create failed', e.message, 'err'); }
  };
}

function openColumnModal(mode, col) {
  const o = col || {};
  const curType = o.dataType || 'varchar';
  const body = `
    <div class="field"><div class="field-head"><span class="field-name">Name</span></div><input id="cName" class="ctl" value="${esc(o.name || '')}" autocomplete="off" /></div>
    <div class="field"><div class="field-head"><span class="field-name">Type</span></div><select id="cType" class="ctl">${CUBE_TYPES.map(t => `<option ${t === curType ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    <div class="field"><div class="field-head"><span class="field-name">Length</span><span class="field-type">varchar/decimal</span></div><input id="cLen" class="ctl" value="${esc(o.length || '')}" placeholder="255" /></div>
    <div class="field"><div class="field-head"><span class="field-name">Default</span></div><input id="cDef" class="ctl" value="${esc(o.defaultValue == null ? '' : o.defaultValue)}" autocomplete="off" /></div>
    <div class="field"><div class="field-head"><span class="field-name">Options</span></div>
      <div class="opt-row"><label class="opt"><input type="checkbox" id="oNN" ${o.nullable === false ? 'checked' : ''}/> not null</label>
      <label class="opt"><input type="checkbox" id="oUQ"/> unique</label></div></div>`;
  const { modal, close } = schemaShell(`${mode === 'add' ? 'Add column' : 'Edit column'} · ${esc(state.table)}`, body, mode === 'add' ? 'Add column' : 'Apply changes');
  modal.querySelector('[data-save]').onclick = async () => {
    const name = modal.querySelector('#cName').value.trim();
    const type = modal.querySelector('#cType').value;
    const len = modal.querySelector('#cLen').value.trim();
    const def = modal.querySelector('#cDef').value.trim();
    const nn = modal.querySelector('#oNN').checked, uq = modal.querySelector('#oUQ').checked;
    if (!/^[A-Za-z_]\w*$/.test(name)) return toast('Invalid column name', '', 'err');

    const directives = [];
    if (mode === 'add') {
      const options = nn ? ['not null'] : ['null'];
      if (uq) options.push('unique');
      const c = { name, type, options };
      if (len && needsLen(type)) c.length = len;
      if (def) c.defaultValue = def;
      directives.push({ kind: 'addColumn', columns: [c] });
    } else {
      if (type !== o.dataType) directives.push({ kind: 'changeType', column: o.name, last: o.dataType, new: type });
      if (needsLen(type) && len !== (o.length || '')) directives.push({ kind: 'changeLength', column: o.name, last: o.length || '', new: len });
      if (def !== (o.defaultValue == null ? '' : String(o.defaultValue))) directives.push({ kind: 'changeDefault', column: o.name, last: o.defaultValue == null ? '' : String(o.defaultValue), new: def });
      const add = [], remove = [];
      if (nn && o.nullable !== false) add.push('not null');
      if (!nn && o.nullable === false) remove.push('not null');
      if (uq) add.push('unique');
      if (add.length || remove.length) directives.push({ kind: 'changeOptions', column: o.name, add, remove });
      if (name !== o.name) directives.push({ kind: 'renameColumn', last: o.name, new: name });
    }
    if (!directives.length) { close(); return toast('No changes', '', 'ok'); }
    try {
      const res = await api.post(`/api/db/${enc(state.db)}/schema/alter`, { table: state.table, directives, label: `${mode}-${name}` });
      toast('Schema updated', res.file || '', 'ok'); close();
      state.defCache = {}; await selectTable(state.table);
    } catch (e) { toast('Alter failed', e.message, 'err'); }
  };
}

async function dropColumnCmd(col) {
  if (!confirm(`Drop column "${col.name}"? Its data is permanently lost.`)) return;
  try {
    await api.post(`/api/db/${enc(state.db)}/schema/alter`, { table: state.table, directives: [{ kind: 'deleteColumn', column: col.name }], label: `drop-${col.name}` });
    toast('Column dropped', col.name, 'ok'); state.defCache = {}; await selectTable(state.table);
  } catch (e) { toast('Drop failed', e.message, 'err'); }
}
async function dropTableCmd() {
  if (!confirm(`Drop table "${state.table}"? This deletes the table AND all its data.`)) return;
  try {
    await api.del(`/api/db/${enc(state.db)}/schema/table/${enc(state.table)}`);
    toast('Table dropped', state.table, 'ok'); state.table = null; state.defCache = {}; await loadTables();
  } catch (e) { toast('Drop table failed', e.message, 'err'); }
}

const LOGO = `<svg class="logo" viewBox="0 0 100 100"><path d="M50 12 L84 32 L84 68 L50 88 L16 68 L16 32 Z" fill="none" stroke="#21CAE4" stroke-width="5"/><path d="M50 40 L66 50 L66 66 L50 76 L34 66 L34 50 Z" fill="#21CAE4"/></svg>`;

state.filters = [];
boot();
