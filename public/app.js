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

// Iconos Lucide (SVG inline, sin CDN).
const LUCIDE = {
  table: '<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
  network: '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  sprout: '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
};
const icon = (name, cls = '') => `<svg class="lucide ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LUCIDE[name] || ''}</svg>`;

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
        ${navItem('tables', 'table', 'Tables')}
        ${navItem('query', 'terminal', 'SQL / Query')}
        ${navItem('schema', 'network', 'Schema Visualizer')}
        ${navItem('triggers', 'zap', 'Triggers')}
        ${navItem('seeders', 'sprout', 'Seeders')}
        ${navItem('migrations', 'history', 'Migrations')}
      </div>
      ${state.section === 'tables' ? `
        <div class="tables-head"><span>Tables · ${state.tables.length}</span></div>
        <button class="btn-newtable" id="newTableBtn">${icon('plus')} New table</button>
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

const navItem = (id, ic, label) => `<div class="nav-item ${state.section === id ? 'active' : ''}" data-nav="${id}"><span class="ic">${icon(ic)}</span>${label}</div>`;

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
  if (state.section === 'seeders') return renderSeeders(main);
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
      ${state.tab === 'data' ? `<button class="btn ghost sm" id="refreshBtn">${icon('refresh')} Refresh</button><button class="btn primary sm" id="insertBtn">${icon('plus')} Insert row</button>` : `<button class="btn danger sm" id="dropTableBtn">${icon('trash')} Drop table</button><button class="btn primary sm" id="addColBtn">${icon('plus')} Add column</button>`}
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
  const pkCols = (state.def.pk && state.def.pk.length) ? state.def.pk : cols.filter(c => c.isPk).map(c => c.name);
  const body = state.rows.map((row, i) => {
    const cells = cols.map(c => {
      const canEdit = pkCols.length && !c.isPk && !isFk(c.name);
      return `<td data-col="${esc(c.name)}" class="${canEdit ? 'editable' : ''}" title="${esc(row[c.name])}">${fmtCell(row[c.name], c.name)}</td>`;
    }).join('');
    return `<tr data-i="${i}"><td class="sel"><div class="row-actions">
        <button class="icon-btn" data-edit="${i}" title="Edit">${icon("pencil")}</button>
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
  if (pkCols.length) {
    const fmt = (v, col) => fmtCell(v, col);
    view.querySelectorAll('td.editable').forEach(td => td.addEventListener('dblclick', () => {
      const colName = td.dataset.col; const i = +td.closest('tr').dataset.i;
      startCellEdit(td, { db: state.db, table: state.table, colName, row: state.rows[i], pkCols, meta: cols.find(x => x.name === colName), fmt });
    }));
  }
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
  main.innerHTML = `<div class="toolbar"><div class="title">Triggers</div><div class="sub">.trigger.cube (JS) · ${esc(state.db)}</div><div class="spacer"></div><button class="btn primary sm" id="newTriggerBtn">${icon('plus')} New trigger</button></div><div class="content" id="view"><div class="center"><div class="spinner"></div></div></div>`;
  const nb = $('#newTriggerBtn'); if (nb) nb.onclick = () => openTriggerModal();
  try {
    const files = await api.get(`/api/db/${enc(state.db)}/cube-triggers`);
    if (!files.length) return void ($('#view').innerHTML = `<div class="empty">${icon('zap', 'big-ic')}<div>No triggers yet</div><button class="btn primary sm" id="emptyTrg">${icon('plus')} New trigger</button></div>`, ($('#emptyTrg') || {}).onclick = () => openTriggerModal());
    window._trgFiles = files; // referencia para el editor
    $('#view').innerHTML = `<div class="pad"><div class="card-list">${files.map((f, fi) => `
      <div class="card"><h4>${icon('zap')} ${esc(f.table)} <span class="chip">${esc(f.file)}</span></h4>
        ${f.triggers.map((t, ti) => `<div class="trg-line"><span class="chip type">${esc(t.type)}</span><span class="trg-nm"><b>${esc(t.name)}</b>${t.description ? ` · ${esc(t.description)}` : ''}</span><button class="btn ghost sm" data-editfn="${fi}:${ti}">${icon('pencil')} Function</button></div>`).join('')}
      </div>`).join('')}</div></div>`;
    $('#view').querySelectorAll('[data-editfn]').forEach((b) => b.onclick = () => { const [fi, ti] = b.dataset.editfn.split(':').map(Number); const f = files[fi]; openTriggerFnEditor(f.triggers[ti], f.triggers, f.file, f.table, ti); });
  } catch (e) { $('#view').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

const TRIGGER_TYPES_UI = ['beforeAdd', 'afterAdd', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete'];
// Crear trigger: solo metadatos (función vacía). Luego se edita con CodeMirror.
function openTriggerModal() {
  const tables = state.tables.map((t) => t.name);
  const body = `
    <div class="field"><div class="field-head"><span class="field-name">Table</span></div><select id="trgTable" class="ctl">${tables.map((t) => `<option>${esc(t)}</option>`).join('')}</select></div>
    <div class="field"><div class="field-head"><span class="field-name">When</span></div><select id="trgType" class="ctl">${TRIGGER_TYPES_UI.map((t) => `<option>${t}</option>`).join('')}</select></div>
    <div class="field"><div class="field-head"><span class="field-name">Name</span></div><input id="trgName" class="ctl" placeholder="validate_user" autocomplete="off"/></div>
    <div class="field"><div class="field-head"><span class="field-name">Description</span></div><input id="trgDesc" class="ctl" autocomplete="off"/></div>
    <p style="color:var(--muted-2);font-size:12px">The trigger is created empty. Then edit its function with the code editor.</p>`;
  const { modal, close } = schemaShell(`New trigger · ${esc(state.db)}`, body, 'Create', false);
  modal.querySelector('[data-save]').onclick = async () => {
    const table = modal.querySelector('#trgTable').value;
    const type = modal.querySelector('#trgType').value;
    const name = modal.querySelector('#trgName').value.trim();
    const description = modal.querySelector('#trgDesc').value.trim();
    if (!/^[A-Za-z_]\w*$/.test(name)) return toast('Invalid trigger name', '', 'err');
    try {
      await api.post(`/api/db/${enc(state.db)}/cube-triggers`, { table, triggers: [{ type, name, description, fn: '' }] });
      toast('Trigger created', name, 'ok'); close(); await renderTriggers($('#main'));
    } catch (e) { toast('Failed', e.message, 'err'); }
  };
}

const TRG_DOC = `// db      → database instance for THIS table's database (query builder)
// oldData → row BEFORE the change: null on insert, otherwise the table row object
// newData → row AFTER the change: null on delete, otherwise the table row object
// gdb     → master instance to reach ANY registered database:
//           gdb.database("name").table("...")...

`;
async function openTriggerFnEditor(trg, allTriggers, file, table, idx) {
  const body0 = (trg.fn && trg.fn.trim()) ? trg.fn : TRG_DOC;
  const html = `
    <div class="trg-sig">@${esc(trg.type)} · ${esc(trg.name)} · ${esc(table)}</div>
    <div class="trg-sig">({ db, oldData, newData, gdb }) => {</div>
    <div class="cm-host"><textarea id="trgBody" spellcheck="false">${esc(body0)}</textarea></div>
    <div class="trg-sig">}</div>`;
  const { modal, close } = schemaShell(`Edit function · ${esc(trg.name)}`, html, 'Save & apply', true);
  const ta = modal.querySelector('#trgBody');
  let cm = null;
  const CM = await loadCodeMirror();
  if (CM) { cm = CM.fromTextArea(ta, { mode: 'text/typescript', theme: 'material-darker', lineNumbers: true, lineWrapping: true, extraKeys: { 'Ctrl-Space': 'autocomplete' } }); setTimeout(() => cm.refresh(), 40); }
  else { ta.className = 'ctl'; ta.rows = 14; }
  modal.querySelector('[data-save]').onclick = async () => {
    const fn = cm ? cm.getValue() : ta.value;
    const triggers = allTriggers.map((t, i) => (i === idx ? Object.assign({}, t, { fn }) : t));
    try {
      await api.post(`/api/db/${enc(state.db)}/cube-triggers`, { table, triggers, file });
      await api.post(`/api/db/${enc(state.db)}/cube-triggers/apply`, {});
      toast('Function saved & applied', trg.name, 'ok'); close(); await renderTriggers($('#main'));
    } catch (e) { toast('Failed', e.message, 'err'); }
  };
}

// ── seeders ──────────────────────────────────────────────────────────────────
async function renderSeeders(main) {
  main.innerHTML = `<div class="toolbar"><div class="title">Seeders</div><div class="sub">.seeder.cube · ${esc(state.db)}</div><div class="spacer"></div><button class="btn primary sm" id="newSeederBtn">${icon('plus')} New seeder</button></div><div class="content" id="view"><div class="center"><div class="spinner"></div></div></div>`;
  const nb = $('#newSeederBtn'); if (nb) nb.onclick = () => openSeederEditor(null);
  try {
    const list = await api.get(`/api/db/${enc(state.db)}/seeders`);
    if (!list.length) return void ($('#view').innerHTML = `<div class="empty">${icon('sprout', 'big-ic')}<div>No seeders for this database</div><button class="btn primary sm" id="emptySeed">${icon('plus')} New seeder</button></div>`, ($('#emptySeed') || {}).onclick = () => openSeederEditor(null));
    $('#view').innerHTML = `<div class="pad"><div class="card-list">${list.map((s) => `
      <div class="card"><h4>${icon('sprout')} ${esc(s.table)}</h4>
        <div class="meta"><span>${esc(s.file)}</span><span>${s.rowCount} row${s.rowCount !== 1 ? 's' : ''}</span><span>${s.fields.length} field${s.fields.length !== 1 ? 's' : ''}</span></div>
        ${s.fields.length ? `<div class="seed-fields">${s.fields.map((f) => `<span class="chip">${esc(f)}</span>`).join(' ')}</div>` : ''}
        <div class="card-actions"><button class="btn ghost sm" data-editseed="${esc(s.file)}">${icon('pencil')} Edit</button><button class="btn ghost sm" data-runseed="${esc(s.file)}">${icon('play')} Run</button></div></div>`).join('')}</div></div>`;
    $('#view').querySelectorAll('[data-editseed]').forEach((b) => b.onclick = () => openSeederEditor(b.dataset.editseed));
    $('#view').querySelectorAll('[data-runseed]').forEach((b) => b.onclick = async () => { if (!confirm('Run this seeder? It inserts its rows into the table.')) return; try { await api.post(`/api/db/${enc(state.db)}/seeders/run`, { name: b.dataset.runseed }); toast('Seeder executed', b.dataset.runseed, 'ok'); } catch (e) { toast('Run failed', e.message, 'err'); } });
  } catch (e) { $('#view').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

async function openSeederEditor(file) {
  let table = '', fields = [], rows = [];
  if (file) { try { const d = await api.get(`/api/db/${enc(state.db)}/seeders/${enc(file)}`); table = d.table; fields = d.fields || []; rows = d.rows || []; } catch (e) { return toast('Load failed', e.message, 'err'); } }
  const tables = state.tables.length ? state.tables : await api.get(`/api/db/${enc(state.db)}/tables`).catch(() => []);
  const tget = (t) => tables.find((x) => x.name === t);
  const auto = (c) => c.autoinc || c.name === 'uuid' || c.name === '_id';
  if (!file && tables.length) { table = table || tables[0].name; fields = (tget(table) ? tget(table).columns : []).filter((c) => !auto(c)).map((c) => c.name); }

  const rowsHtml = () => rows.map((r, ri) => `<div class="seed-row" data-ri="${ri}">${fields.map((f, fi) => `<input class="seed-cell" data-ri="${ri}" data-fi="${fi}" value="${esc(r[fi] == null ? '' : r[fi])}" placeholder="${esc(f)}"/>`).join('')}<button class="icon-btn seed-del" data-ri="${ri}">${icon('trash')}</button></div>`).join('');
  const headHtml = () => `${fields.map((f) => `<span>${esc(f)}</span>`).join('')}<span></span>`;
  const body = `
    <div class="field"><div class="field-head"><span class="field-name">Table</span></div><select id="seedTable" class="ctl" ${file ? 'disabled' : ''}>${tables.map((t) => `<option ${t.name === table ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
    <div class="cols-head"><span>ROWS · ${fields.length} field${fields.length !== 1 ? 's' : ''}</span><button class="btn ghost sm" id="seedAddRow">${icon('plus')} row</button></div>
    <div class="seed-head" id="seedHead">${headHtml()}</div>
    <div id="seedRows">${rowsHtml()}</div>`;
  const { modal, close } = schemaShell(`${file ? 'Edit' : 'New'} seeder${table ? ` · ${esc(table)}` : ''}`, body, file ? 'Save' : 'Create seeder', true);
  const bindRows = () => {
    modal.querySelectorAll('.seed-cell').forEach((inp) => inp.addEventListener('input', () => { rows[+inp.dataset.ri][+inp.dataset.fi] = inp.value; }));
    modal.querySelectorAll('.seed-del').forEach((b) => b.addEventListener('click', () => { rows.splice(+b.dataset.ri, 1); rerender(); }));
  };
  const rerender = () => { modal.querySelector('#seedRows').innerHTML = rowsHtml(); modal.querySelector('#seedHead').innerHTML = headHtml(); bindRows(); };
  bindRows();
  modal.querySelector('#seedAddRow').onclick = () => { rows.push(fields.map(() => '')); rerender(); };
  const tsel = modal.querySelector('#seedTable');
  if (tsel && !file) tsel.onchange = () => { table = tsel.value; fields = (tget(table) ? tget(table).columns : []).filter((c) => !auto(c)).map((c) => c.name); rows = []; rerender(); };
  modal.querySelector('[data-save]').onclick = async () => {
    if (!table) return toast('Pick a table', '', 'err');
    try { const res = await api.post(`/api/db/${enc(state.db)}/seeders`, { table, fields, rows, file }); toast('Seeder saved', res.file, 'ok'); close(); renderSeeders($('#main')); }
    catch (e) { toast('Save failed', e.message, 'err'); }
  };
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
const queryState = { sql: '', mode: 'sql', saved: { folders: [], queries: [] }, results: null, expanded: new Set(), currentFolder: '' };

const CROSS_EXAMPLE = `// Cross-database query — you have db('name') for ANY configured database.
// Example: orders (one db) enriched with users (another db) by user_id.
const users  = await db('DB_A').table('users').get();
const orders = await db('DB_B').table('orders').get();
return orders.map(o => ({ ...o, user: users.find(u => u.id === o.user_id) }));`;

async function renderQuery(main) {
  const isMongo = /mongo/.test(String(state.dbType));
  const cross = queryState.mode === 'cross';
  const ph = cross ? CROSS_EXAMPLE.replace(/DB_A|DB_B/g, () => (state.databases[0] || {}).name || 'db') : (isMongo ? '{ "find": "users", "limit": 20 }' : 'SELECT * FROM users LIMIT 50;');
  main.innerHTML = `
    <div class="toolbar">
      <div class="title">Query</div>
      <div class="seg"><button data-mode="sql" class="${!cross ? 'active' : ''}">SQL</button><button data-mode="cross" class="${cross ? 'active' : ''}">Cross-DB</button></div>
      <div class="sub">${cross ? `db(): ${esc(state.databases.map(d => d.name).join(', '))}` : (isMongo ? 'MongoDB command (JSON)' : 'SQL')} · ${esc(state.db)}</div>
      <div class="spacer"></div>
      <button class="btn ghost sm" id="qSave">${icon('save')} Save</button>
      <button class="btn primary sm" id="qRun">${icon('play')} Run <span class="kbd">⌘⏎</span></button>
    </div>
    <div class="query-layout">
      <aside class="query-saved">
        <div class="qs-head"><span>SAVED</span><button class="btn ghost xs" id="newGroupBtn">${icon("plus")} Group</button></div>
        <div id="qsList" class="qs-list"></div>
      </aside>
      <div class="query-main">
        <div class="q-editor-wrap">
          <textarea id="qEditor" class="q-editor" spellcheck="false" placeholder="${esc(ph)}">${esc(queryState.sql)}</textarea>
          <div id="qHints" class="q-hints"></div>
        </div>
        <div class="query-results" id="qResults"><div class="empty"><div class="big">‹›</div><div>Run a query to see the result</div></div></div>
      </div>
    </div>`;
  $('#qRun').onclick = runQuery;
  $('#qSave').onclick = saveCurrentQuery;
  main.querySelectorAll('[data-mode]').forEach((b) => b.onclick = () => { if (queryState.mode === b.dataset.mode) return; queryState.mode = b.dataset.mode; queryState.sql = ''; queryState.results = null; renderQuery(main); });
  const ng = $('#newGroupBtn'); if (ng) ng.onclick = async () => { const n = prompt('New group name:'); if (!n) return; try { await api.post('/api/queries/folder', { path: n.trim() }); queryState.expanded.add(n.trim()); loadSavedQueries(); } catch (e) { toast('Failed', e.message, 'err'); } };
  const ed = $('#qEditor');
  ed.addEventListener('input', (e) => { queryState.sql = e.target.value; });
  ed.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runQuery(); } });
  queryState.cm = null;
  loadQuerySchema();
  mountSqlEditor(ed, queryState.mode);
  await loadSavedQueries();
  if (queryState.results) renderQueryResults();
}

function qFolderTree() {
  const { folders, queries } = queryState.saved;
  const root = { path: '', name: '', children: {}, queries: [] };
  const node = (p) => {
    if (!p) return root;
    let n = root, acc = '';
    for (const part of p.split('/')) { acc = acc ? acc + '/' + part : part; if (!n.children[part]) n.children[part] = { name: part, path: acc, children: {}, queries: [] }; n = n.children[part]; }
    return n;
  };
  (folders || []).forEach((f) => node(f));
  (queries || []).filter((q) => !q.db || q.db === state.db).forEach((q) => node(q.folder || '').queries.push(q));
  return root;
}
function renderQTree(node, depth) {
  let h = '';
  Object.keys(node.children).sort().forEach((k) => {
    const f = node.children[k]; const open = queryState.expanded.has(f.path); const active = queryState.currentFolder === f.path;
    h += `<div class="tree-folder ${active ? 'active' : ''}" data-folder="${esc(f.path)}" style="padding-left:${8 + depth * 13}px">
      <span class="tf-caret" data-toggle="${esc(f.path)}">${open ? '▾' : '▸'}</span>
      <span class="tf-name" data-toggle="${esc(f.path)}">${esc(f.name)}</span>
      <span class="tf-actions"><button class="icon-btn" data-addsub="${esc(f.path)}" title="New subfolder">＋</button><button class="icon-btn" data-renamef="${esc(f.path)}" title="Rename">✎</button><button class="icon-btn" data-delf="${esc(f.path)}" title="Delete">🗑</button></span></div>`;
    if (open) h += renderQTree(f, depth + 1);
  });
  node.queries.forEach((q) => {
    h += `<div class="tree-query" draggable="true" data-id="${esc(q.id)}" style="padding-left:${8 + depth * 13 + 18}px">
      <span class="tq-name" title="${esc(q.sql)}">${esc(q.name)}</span>
      <span class="tq-actions"><button class="icon-btn" data-renameq="${esc(q.id)}" title="Rename">✎</button><button class="icon-btn" data-delq="${esc(q.id)}" title="Delete">✕</button></span></div>`;
  });
  return h;
}
async function loadSavedQueries() {
  try { queryState.saved = await api.get('/api/queries'); } catch { queryState.saved = { folders: [], queries: [] }; }
  const el = $('#qsList'); if (!el) return;
  const inner = renderQTree(qFolderTree(), 0);
  el.innerHTML = `<div class="tree-root" data-folder="">${inner || '<div class="qs-empty">No saved queries yet.<br>＋ create a group or Save a query.</div>'}</div>`;
  bindQTree(el);
}
function bindQTree(el) {
  const reload = () => loadSavedQueries();
  el.querySelectorAll('[data-toggle]').forEach((n) => n.addEventListener('click', (e) => {
    e.stopPropagation(); const p = n.dataset.toggle;
    if (queryState.expanded.has(p)) queryState.expanded.delete(p); else queryState.expanded.add(p);
    queryState.currentFolder = p; reload();
  }));
  el.querySelectorAll('[data-addsub]').forEach((b) => b.addEventListener('click', async (e) => { e.stopPropagation(); const n = prompt('New subfolder:'); if (!n) return; try { await api.post('/api/queries/folder', { path: b.dataset.addsub + '/' + n.trim() }); queryState.expanded.add(b.dataset.addsub); reload(); } catch (err) { toast('Failed', err.message, 'err'); } }));
  el.querySelectorAll('[data-renamef]').forEach((b) => b.addEventListener('click', async (e) => { e.stopPropagation(); const old = b.dataset.renamef; const parts = old.split('/'); const n = prompt('Rename folder:', parts[parts.length - 1]); if (!n) return; const newPath = [...parts.slice(0, -1), n.trim()].join('/'); try { await api.patch('/api/queries/folder', { path: old, newPath }); reload(); } catch (err) { toast('Failed', err.message, 'err'); } }));
  el.querySelectorAll('[data-delf]').forEach((b) => b.addEventListener('click', async (e) => { e.stopPropagation(); if (!confirm(`Delete folder "${b.dataset.delf}"? Its queries move to the root.`)) return; try { await api.del('/api/queries/folder?path=' + enc(b.dataset.delf)); reload(); } catch (err) { toast('Failed', err.message, 'err'); } }));
  el.querySelectorAll('.tree-query').forEach((row) => {
    row.addEventListener('click', (e) => { if (e.target.closest('[data-renameq],[data-delq]')) return; const q = queryState.saved.queries.find((x) => x.id === row.dataset.id); if (q) { queryState.sql = q.sql; if (queryState.cm) queryState.cm.setValue(q.sql); else { const ed = $('#qEditor'); if (ed) ed.value = q.sql; } } });
    row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/qid', row.dataset.id); row.classList.add('dragging'); });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
  });
  el.querySelectorAll('[data-renameq]').forEach((b) => b.addEventListener('click', async (e) => { e.stopPropagation(); const q = queryState.saved.queries.find((x) => x.id === b.dataset.renameq); const n = prompt('Rename query:', q ? q.name : ''); if (!n) return; try { await api.patch('/api/queries/' + enc(b.dataset.renameq), { name: n.trim() }); reload(); } catch (err) { toast('Failed', err.message, 'err'); } }));
  el.querySelectorAll('[data-delq]').forEach((b) => b.addEventListener('click', async (e) => { e.stopPropagation(); if (!confirm('Delete this saved query?')) return; try { await api.del('/api/queries/' + enc(b.dataset.delq)); reload(); } catch (err) { toast('Failed', err.message, 'err'); } }));
  // Drop targets (mover query a carpeta / a root)
  [...el.querySelectorAll('.tree-folder'), el.querySelector('.tree-root')].filter(Boolean).forEach((t) => {
    t.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); t.classList.add('drop-hover'); });
    t.addEventListener('dragleave', (e) => { e.stopPropagation(); t.classList.remove('drop-hover'); });
    t.addEventListener('drop', async (e) => { e.preventDefault(); e.stopPropagation(); t.classList.remove('drop-hover'); const id = e.dataTransfer.getData('text/qid'); if (!id) return; try { await api.patch('/api/queries/' + enc(id), { folder: t.dataset.folder || '' }); reload(); } catch (err) { toast('Move failed', err.message, 'err'); } });
  });
}

async function runQuery() {
  const code = (queryState.cm ? queryState.cm.getValue() : (($('#qEditor') && $('#qEditor').value) || queryState.sql || '')).trim();
  if (!code) return;
  queryState.sql = code;
  const box = $('#qResults'); box.innerHTML = `<div class="center"><div class="spinner"></div></div>`;
  try {
    queryState.results = queryState.mode === 'cross'
      ? await api.post('/api/cross', { code })
      : await api.post(`/api/db/${enc(state.db)}/query`, { sql: code });
    renderQueryResults();
  } catch (e) { box.innerHTML = `<div class="q-error">${esc(e.message)}</div>`; }
}

function fmtScalar(v, html) {
  if (v == null) return html ? '<span class="cell-null">NULL</span>' : 'NULL';
  if (typeof v === 'object') { const s = JSON.stringify(v); return html ? esc(shorten(s)) : s; }
  return html ? esc(shorten(String(v))) : String(v);
}

// Edición inline de una celda (compartida por el grid de datos y los resultados
// de la consola). Guarda con PATCH usando la PK de la fila.
function startCellEdit(td, ctx) {
  if (td.querySelector('.cell-editor')) return;
  const { db, table, colName, row, pkCols, meta, fmt } = ctx;
  const orig = row[colName];
  const type = meta ? String(meta.dataType || '') : '';
  td.classList.add('editing');
  let input;
  if (meta && meta.enumValues && meta.enumValues.length) {
    input = document.createElement('select');
    input.innerHTML = meta.enumValues.map((v) => `<option ${String(v) === String(orig) ? 'selected' : ''}>${esc(v)}</option>`).join('');
  } else if (/bool/.test(type)) {
    input = document.createElement('select');
    input.innerHTML = `<option value="">NULL</option><option value="true" ${orig === true ? 'selected' : ''}>true</option><option value="false" ${orig === false ? 'selected' : ''}>false</option>`;
  } else {
    input = document.createElement('input');
    input.value = orig == null ? '' : (typeof orig === 'object' ? JSON.stringify(orig) : String(orig));
  }
  input.className = 'cell-editor';
  td.innerHTML = ''; td.appendChild(input); input.focus(); try { input.select && input.select(); } catch { /* select */ }
  let done = false;
  const restore = (v) => { td.classList.remove('editing'); td.innerHTML = fmt(v, colName); };
  const cancel = () => { if (done) return; done = true; restore(orig); };
  const commit = async () => {
    if (done) return; done = true;
    let v = input.value;
    if (/bool/.test(type)) v = v === '' ? null : v === 'true';
    else if (v === '') v = null;
    else if (/int|serial/.test(type)) v = parseInt(v, 10);
    else if (/decimal|float|double|numeric/.test(type)) v = parseFloat(v);
    else if (/json/.test(type)) { try { v = JSON.parse(v); } catch { /* string */ } }
    if (v === orig || (v == null && orig == null)) { restore(orig); return; }
    td.classList.remove('editing'); td.innerHTML = `<span class="spinner" style="width:12px;height:12px"></span>`;
    try {
      const pk = {}; for (const p of pkCols) pk[p] = row[p];
      await api.patch(`/api/db/${enc(db)}/tables/${enc(table)}/rows`, { pk, values: { [colName]: v } });
      row[colName] = v; td.innerHTML = fmt(v, colName); toast('Cell updated', '', 'ok');
    } catch (e) { td.innerHTML = fmt(orig, colName); toast('Update failed', e.message, 'err'); }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); cancel(); } });
  input.addEventListener('blur', commit);
}

function renderQueryResults() {
  const box = $('#qResults'); if (!box) return;
  const r = queryState.results; if (!r) return;
  if (r.error) { box.innerHTML = `<div class="q-error">✕ ${esc(r.error)}</div>`; return; }
  const rows = r.rows || [], cols = r.columns || [];
  if (!rows.length) { box.innerHTML = `<div class="q-ok">✓ Query executed · 0 rows returned</div>`; return; }
  const meta = r.colMeta || {};
  const editable = !!r.editable;
  const head = cols.map((c) => `<th>${esc(c)}${(r.pk || []).includes(c) ? ' <span class="pk-badge">PK</span>' : ''}</th>`).join('');
  const body = rows.map((row, i) => `<tr data-i="${i}">${cols.map((c) => {
    const canEdit = editable && meta[c] && !(r.pk || []).includes(c);
    return `<td data-col="${esc(c)}" class="${canEdit ? 'editable' : ''}" title="${esc(fmtScalar(row[c]))}">${fmtScalar(row[c], true)}</td>`;
  }).join('')}</tr>`).join('');
  const hint = editable ? `· <span class="q-editable">editable — double-click a cell</span>` : (r.source ? '· read-only (needs a primary key)' : '');
  box.innerHTML = `<div class="q-count">${rows.length} row${rows.length !== 1 ? 's' : ''}${r.source ? ` from <b>${esc(r.source)}</b>` : ''} ${hint}</div><div class="grid-wrap"><table class="grid"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  if (editable) {
    const fmt = (v) => fmtScalar(v, true);
    box.querySelectorAll('td.editable').forEach((td) => td.addEventListener('dblclick', () => {
      const colName = td.dataset.col; const i = +td.closest('tr').dataset.i;
      startCellEdit(td, { db: state.db, table: r.source, colName, row: rows[i], pkCols: r.pk, meta: meta[colName], fmt });
    }));
  }
}

async function saveCurrentQuery() {
  const sql = (queryState.cm ? queryState.cm.getValue() : (($('#qEditor') && $('#qEditor').value) || queryState.sql || '')).trim();
  if (!sql) return toast('Nothing to save', 'Write a query first', 'err');
  const name = prompt('Save query as:', 'My query');
  if (!name) return;
  const folder = queryState.currentFolder || '';
  try { await api.post('/api/queries', { name, db: state.db, sql, folder }); toast('Query saved', folder ? `${folder}/${name}` : name, 'ok'); loadSavedQueries(); }
  catch (e) { toast('Save failed', e.message, 'err'); }
}

// Autocompletado del editor: tablas y columnas de la base actual + keywords SQL.
async function loadQuerySchema() {
  try {
    const tables = await api.get(`/api/db/${enc(state.db)}/tables`);
    const columns = {}; const all = new Set();
    for (const t of tables) { columns[t.name] = t.columns.map((c) => c.name); t.columns.forEach((c) => all.add(c.name)); }
    queryState.schema = { tables: tables.map((t) => t.name), columns, allColumns: [...all] };
  } catch { queryState.schema = { tables: [], columns: {}, allColumns: [] }; }
}
const SQL_KW = ['SELECT', 'FROM', 'WHERE', 'INSERT INTO', 'UPDATE', 'SET', 'DELETE FROM', 'VALUES', 'JOIN', 'LEFT JOIN', 'INNER JOIN', 'ON', 'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET', 'AND', 'OR', 'NOT', 'IS NULL', 'IS NOT NULL', 'LIKE', 'IN', 'BETWEEN', 'AS', 'DISTINCT', 'ASC', 'DESC', 'COUNT(', 'SUM(', 'AVG(', 'MIN(', 'MAX('];
// CodeMirror cargado perezosamente desde CDN (con fallback a textarea si no hay red).
let _cmPromise = null;
function loadCodeMirror() {
  if (window.CodeMirror) return Promise.resolve(window.CodeMirror);
  if (_cmPromise) return _cmPromise;
  const base = 'https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.16';
  const addCss = (href) => new Promise((r) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.onload = r; l.onerror = r; document.head.appendChild(l); });
  const addJs = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  _cmPromise = (async () => {
    try {
      await Promise.all([addCss(base + '/codemirror.min.css'), addCss(base + '/theme/material-darker.min.css'), addCss(base + '/addon/hint/show-hint.min.css')]);
      await addJs(base + '/codemirror.min.js');
      await Promise.all([addJs(base + '/mode/sql/sql.min.js'), addJs(base + '/mode/javascript/javascript.min.js'), addJs(base + '/addon/hint/show-hint.min.js')]);
      return window.CodeMirror || null;
    } catch { return null; }
  })();
  return _cmPromise;
}

// Sugerencias contextuales para el editor SQL (CodeMirror show-hint).
function sqlHint(cm, CM) {
  const cur = cm.getCursor();
  const line = cm.getLine(cur.line).slice(0, cur.ch);
  const wm = line.match(/[\w.]*$/); const word = wm ? wm[0] : '';
  const from = CM.Pos(cur.line, cur.ch - word.length), to = cur;
  const sc = queryState.schema || { tables: [], columns: {}, allColumns: [] };
  let list = [];
  if (word.includes('.')) {
    const [tbl, part] = word.split('.');
    list = (sc.columns[tbl] || []).filter((x) => x.toLowerCase().startsWith((part || '').toLowerCase()));
  } else {
    const before = cm.getRange(CM.Pos(0, 0), cur).toUpperCase();
    const toks = before.split(/[\s(,;]+/).filter(Boolean); let kw = '';
    for (let i = toks.length - 2; i >= 0; i--) { if (['SELECT', 'FROM', 'WHERE', 'JOIN', 'ON', 'SET', 'GROUP', 'ORDER', 'HAVING', 'AND', 'OR', 'UPDATE', 'INTO', 'VALUES', 'DELETE', 'BY', 'LIMIT', 'OFFSET', 'AS'].includes(toks[i])) { kw = toks[i]; break; } }
    const low = word.toLowerCase();
    const tabs = sc.tables.filter((t) => t.toLowerCase().startsWith(low));
    const cols = sc.allColumns.filter((x) => x.toLowerCase().startsWith(low) && !sc.tables.includes(x));
    const kws = SQL_KW.filter((k) => k.toLowerCase().startsWith(low));
    if (['FROM', 'JOIN', 'INTO', 'UPDATE'].includes(kw)) list = tabs;
    else if (['SELECT', 'WHERE', 'ON', 'SET', 'AND', 'OR', 'BY', 'HAVING', 'VALUES'].includes(kw)) list = [...cols, ...tabs];
    else list = [...kws, ...tabs, ...cols];
  }
  return { list: list.slice(0, 25), from, to };
}

async function mountSqlEditor(ta, mode) {
  const CM = await loadCodeMirror();
  if (!CM) { if (mode !== 'cross') setupEditorAC(ta, $('#qHints')); return; } // sin red → textarea + autocompletado propio (solo SQL)
  const cross = mode === 'cross';
  const cm = CM.fromTextArea(ta, {
    mode: cross ? 'text/typescript' : 'text/x-sql', theme: 'material-darker', lineWrapping: true, lineNumbers: cross,
    extraKeys: cross
      ? { 'Cmd-Enter': () => runQuery(), 'Ctrl-Enter': () => runQuery() }
      : { 'Ctrl-Space': (c) => c.showHint({ hint: () => sqlHint(c, CM), completeSingle: false }), 'Cmd-Enter': () => runQuery(), 'Ctrl-Enter': () => runQuery() },
  });
  cm.on('change', () => { queryState.sql = cm.getValue(); });
  if (!cross) cm.on('inputRead', (c, ch) => { if (/[\w.]/.test((ch.text && ch.text[0]) || '')) c.showHint({ hint: () => sqlHint(c, CM), completeSingle: false }); });
  queryState.cm = cm;
  setTimeout(() => cm.refresh(), 40);
}

// Coordenadas del cursor dentro del textarea (técnica del div espejo).
function caretXY(ta) {
  const s = getComputedStyle(ta);
  const div = document.createElement('div');
  ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'textTransform', 'wordSpacing'].forEach((p) => { div.style[p] = s[p]; });
  Object.assign(div.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', wordWrap: 'break-word', overflow: 'hidden', left: '0', top: '0', height: 'auto' });
  div.textContent = ta.value.slice(0, ta.selectionStart);
  const span = document.createElement('span'); span.textContent = ta.value.slice(ta.selectionStart) || '.'; div.appendChild(span);
  ta.parentNode.appendChild(div);
  const x = span.offsetLeft - ta.scrollLeft;
  const y = span.offsetTop - ta.scrollTop + parseInt(s.lineHeight || s.fontSize, 10);
  div.remove();
  return { x, y };
}

function setupEditorAC(ta, box) {
  let items = [], idx = -1;
  const close = () => { box.style.display = 'none'; box.innerHTML = ''; items = []; idx = -1; };
  const token = () => { const s = ta.value.slice(0, ta.selectionStart); const m = s.match(/[\w.]*$/); return { text: m ? m[0] : '', start: ta.selectionStart - (m ? m[0].length : 0) }; };
  const render = () => {
    box.innerHTML = items.map((it, i) => `<div class="ac-hint ${i === idx ? 'active' : ''}" data-i="${i}"><span class="ah-kind ${it.kind}">${it.kind[0].toUpperCase()}</span><span class="ah-l">${esc(it.label)}</span>${it.table ? `<span class="ah-t">${esc(it.table)}</span>` : ''}</div>`).join('');
    const { x, y } = caretXY(ta);
    box.style.left = Math.max(6, Math.min(x, ta.clientWidth - 250)) + 'px';
    box.style.top = (y + 4) + 'px';
    box.style.display = 'block';
  };
  const lastKeyword = (before) => {
    const toks = before.toUpperCase().split(/[\s(,;]+/).filter(Boolean);
    const KW = ['SELECT', 'FROM', 'WHERE', 'JOIN', 'ON', 'SET', 'GROUP', 'ORDER', 'HAVING', 'AND', 'OR', 'UPDATE', 'INTO', 'VALUES', 'DELETE', 'BY', 'LIMIT', 'OFFSET', 'AS'];
    for (let i = toks.length - 1; i >= 0; i--) if (KW.includes(toks[i])) return toks[i];
    return '';
  };
  const compute = () => {
    const { text, start } = token();
    if (!text) return close();
    const sc = queryState.schema || { tables: [], columns: {}, allColumns: [] };
    const low = text.toLowerCase();
    let c = [];
    if (text.includes('.')) {
      const [tbl, partial] = text.split('.');
      c = (sc.columns[tbl] || []).filter((x) => x.toLowerCase().startsWith((partial || '').toLowerCase())).map((x) => ({ label: x, insert: x, kind: 'column', table: tbl }));
    } else {
      const kw = lastKeyword(ta.value.slice(0, start));
      const tabs = sc.tables.filter((t) => t.toLowerCase().startsWith(low)).map((t) => ({ label: t, insert: t, kind: 'table' }));
      const cols = sc.allColumns.filter((x) => x.toLowerCase().startsWith(low) && !sc.tables.includes(x)).map((x) => ({ label: x, insert: x, kind: 'column' }));
      const kws = SQL_KW.filter((k) => k.toLowerCase().startsWith(low)).map((k) => ({ label: k, insert: k, kind: 'keyword' }));
      // Contexto: tras FROM/JOIN/UPDATE/INTO → tablas; tras SELECT/WHERE/etc → columnas+tablas (sin keywords); al inicio → keywords+tablas.
      if (['FROM', 'JOIN', 'INTO', 'UPDATE'].includes(kw)) c = tabs;
      else if (['SELECT', 'WHERE', 'ON', 'SET', 'AND', 'OR', 'BY', 'HAVING', 'VALUES'].includes(kw)) c = [...cols, ...tabs];
      else c = [...kws, ...tabs];
    }
    items = c.slice(0, 9); idx = items.length ? 0 : -1;
    if (!items.length) return close();
    render();
  };
  const insert = (it) => {
    if (!it) return;
    const { start } = token();
    const before = ta.value.slice(0, start), after = ta.value.slice(ta.selectionStart);
    const ins = it.insert + (it.kind === 'keyword' && !it.insert.endsWith('(') ? ' ' : '');
    ta.value = before + ins + after;
    ta.selectionStart = ta.selectionEnd = (before + ins).length;
    queryState.sql = ta.value; close(); ta.focus();
  };
  ta.addEventListener('input', compute);
  ta.addEventListener('keydown', (e) => {
    if (box.style.display === 'none' || !items.length) return;
    if (e.key === 'ArrowDown') { idx = (idx + 1) % items.length; render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { idx = (idx - 1 + items.length) % items.length; render(); e.preventDefault(); }
    else if (e.key === 'Tab' || (e.key === 'Enter' && !e.ctrlKey && !e.metaKey)) { insert(items[idx]); e.preventDefault(); }
    else if (e.key === 'Escape') { close(); }
  });
  ta.addEventListener('blur', () => setTimeout(close, 150));
  ta.addEventListener('scroll', close);
  box.addEventListener('mousedown', (e) => { const it = e.target.closest('.ac-hint'); if (it) { e.preventDefault(); insert(items[+it.dataset.i]); } });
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
    <label title="index"><input type="checkbox" class="cr-ix" ${c.index ? 'checked' : ''}/>IX</label>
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
    if (g('.cr-ix').checked) options.push('index');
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
      <label class="opt"><input type="checkbox" id="oUQ"/> unique</label>
      <label class="opt"><input type="checkbox" id="oIX"/> index</label></div></div>`;
  const { modal, close } = schemaShell(`${mode === 'add' ? 'Add column' : 'Edit column'} · ${esc(state.table)}`, body, mode === 'add' ? 'Add column' : 'Apply changes');
  modal.querySelector('[data-save]').onclick = async () => {
    const name = modal.querySelector('#cName').value.trim();
    const type = modal.querySelector('#cType').value;
    const len = modal.querySelector('#cLen').value.trim();
    const def = modal.querySelector('#cDef').value.trim();
    const nn = modal.querySelector('#oNN').checked, uq = modal.querySelector('#oUQ').checked, ix = modal.querySelector('#oIX').checked;
    if (!/^[A-Za-z_]\w*$/.test(name)) return toast('Invalid column name', '', 'err');

    const directives = [];
    if (mode === 'add') {
      const options = nn ? ['not null'] : ['null'];
      if (uq) options.push('unique');
      if (ix) options.push('index');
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
      if (ix) add.push('index');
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
