/**
 * Inventory sync (single table): messy source sheet -> one clean "assets" sheet.
 *
 * Install: open the clean "DB-ready" workbook > Extensions > Apps Script > replace the code with this file > Save.
 * Reload the sheet. A menu "Inventory sync" appears. Run "Dry run" first, then "Run sync now", then "Install nightly trigger".
 *
 * Tabs this script uses in the workbook:
 *   assets     the one data table (rebuilt every run)
 *   overrides  your manual fixes: asset_id | field | value   (re-applied every run)
 *   log        one line per run
 *
 * Never reads "Perkiraan nilai (Rp)". The value column is not copied anywhere.
 */

const SOURCE_ID = 'YOUR_SOURCE_SPREADSHEET_ID';   // the messy sheet people edit by hand
const MACHINE_TAB = 'Mesin Besar';
const PART_TABS = ['Valve & Piping', 'Storage', 'Motor & Pompa', 'Kelistrikan', 'Utilitas'];
const TZ = 'Australia/Melbourne';
const RUN_HOUR = 3;          // nightly run time (Melbourne)
const MAX_DROP = 0.05;       // abort if active rows drop by more than 5%
const NOTIFY_EMAIL = '';     // optional: your own address to get an email on abort/error. Empty = off.

const ASSET_COLS = [
  ['asset_id', 'text'], ['source_group', 'text'], ['category', 'text'], ['type', 'text'], ['name', 'text'],
  ['year_made', 'num'], ['serial_no', 'text'], ['country', 'text'], ['qty', 'num'], ['unit', 'text'],
  ['location_code', 'text'], ['readiness', 'text'], ['stage', 'text'], ['is_complete', 'num'],
  ['owner_status', 'text'],
  ['steam_capacity_tph', 'num'], ['max_pressure_bar', 'num'], ['fuel', 'text'],
  ['size_inch', 'num'], ['power_kw', 'num'], ['pump_inlet_in', 'num'], ['pump_outlet_in', 'num'],
  ['flow_m3h', 'num'], ['head_m', 'num'], ['part_number', 'text'], ['compatible_with', 'text'],
  ['documents', 'text'], ['photo_url', 'text'], ['old_id', 'text'], ['notes', 'text'], ['spec_text', 'text'],
  ['review_flags', 'text'], ['is_active', 'num'], ['last_seen', 'text']
];

/* ---------- menu + trigger ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Inventory sync')
    .addItem('Dry run (no write)', 'syncDryRun')
    .addItem('Run sync now', 'syncNightly')
    .addItem('Install nightly trigger', 'installTrigger')
    .addToUi();
}

function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncNightly') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncNightly').timeBased().atHour(RUN_HOUR).nearMinute(0).everyDays(1).inTimezone(TZ).create();
  SpreadsheetApp.getActiveSpreadsheet().toast('Nightly trigger set for ~' + RUN_HOUR + ':00 ' + TZ);
}

/* ---------- entry points ---------- */

function syncNightly() { runLocked_(false); }
function syncDryRun() { runLocked_(true); }

function runLocked_(dry) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  try {
    run_(ss, dry);
  } catch (e) {
    log_(ss, 'ERROR', String((e && e.stack) || e), '', '', '', '');
    notify_('Inventory sync error: ' + e);
  } finally {
    lock.releaseLock();
  }
}

/* ---------- main ---------- */

function run_(ss, dry) {
  const src = SpreadsheetApp.openById(SOURCE_ID);
  const read = readSource_(src);
  if (read.problems.length) {
    return abort_(ss, 'ABORTED: ' + read.problems.join(' | '));
  }
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');

  // duplicate IDs
  const seen = {};
  const dups = [];
  read.rows.forEach(function (r) { if (seen[r.id]) dups.push(r.id); seen[r.id] = true; });
  if (dups.length) return abort_(ss, 'ABORTED: duplicate asset_id in source: ' + dups.slice(0, 10).join(', '));

  // build the new table
  const assets = [], raw = {};
  read.rows.forEach(function (r) {
    const rd = readiness_(r.cond);
    const ys = yearSerial_(r.yearserial);
    const qu = r.machine ? { qty: 1, unit: 'unit' } : qty_(r.qty);
    assets.push({
      asset_id: r.id, source_group: r.grp, category: r.cat, type: r.typ, name: r.nama,
      year_made: ys.year, serial_no: ys.serial, country: country_(r.country),
      qty: qu.qty, unit: qu.unit,
      location_code: locationCode_(r.loc), readiness: rd, stage: stage_(r.cond, rd),
      is_complete: complete_(r.cond), owner_status: owner_(r.status),
      steam_capacity_tph: r.machine ? steam_(r.spec, r.cat) : '',
      max_pressure_bar: r.machine ? pressure_(r.spec) : '',
      fuel: r.machine ? fuel_(r.spec) : '',
      size_inch: r.machine ? '' : sizeInch_(r.spec, r.grp),
      power_kw: (r.grp === 'Motor & Pompa') ? powerKw_(r.spec, r.typ) : '',
      pump_inlet_in: (r.grp === 'Motor & Pompa') ? inchAfter_(r.spec, 'inlet') : '',
      pump_outlet_in: (r.grp === 'Motor & Pompa') ? inchAfter_(r.spec, 'outlet') : '',
      flow_m3h: (r.grp === 'Motor & Pompa') ? flowM3h_(r.spec) : '',
      head_m: (r.grp === 'Motor & Pompa') ? headM_(r.spec) : '',
      part_number: r.machine ? '' : partNumber_(r.nama),
      compatible_with: r.machine ? '' : clean_(r.compat),
      documents: r.docs, photo_url: r.photo, old_id: oldId_(r.notes), notes: r.notes, spec_text: r.spec,
      review_flags: '', is_active: 1, last_seen: today
    });
    raw[r.id] = { spec: r.spec };
  });

  // previous state (for removed IDs, change counts, drop check)
  const prevAssets = readTable_(ss.getSheetByName('assets'));
  const prevActive = prevAssets.filter(function (r) { return Number(r.is_active) === 1; });
  if (prevActive.length >= 20 && assets.length < prevActive.length * (1 - MAX_DROP)) {
    return abort_(ss, 'ABORTED: active rows dropped from ' + prevActive.length + ' to ' + assets.length + ' (more than ' + (MAX_DROP * 100) + '%)');
  }

  // overrides, then flags (so fixed values disappear from review_flags)
  const byId = {};
  assets.forEach(function (a) { byId[a.asset_id] = a; });
  const warnings = applyOverrides_(ss, byId);
  const flagged = buildFlags_(assets, raw);

  // diff counts
  const prevById = {};
  prevAssets.forEach(function (p) { prevById[p.asset_id] = p; });
  let added = 0, changed = 0, removed = 0;
  assets.forEach(function (a) {
    const p = prevById[a.asset_id];
    if (!p) { added++; return; }
    if (sig_(a) !== sig_(p)) changed++;
  });
  const keep = [];
  prevAssets.forEach(function (p) {
    if (!byId[p.asset_id]) {
      if (Number(p.is_active) === 1) removed++;
      p.is_active = 0;
      keep.push(p);
    }
  });
  const finalRows = assets.concat(keep);

  const summary = 'rows ' + assets.length + ', flagged ' + flagged +
    (warnings.length ? ', warnings: ' + warnings.join('; ') : '');

  if (dry) {
    log_(ss, 'DRY RUN OK', summary, added, changed, removed, assets.length);
    return;
  }
  write_(ss, 'assets', ASSET_COLS, finalRows);
  log_(ss, 'OK', summary, added, changed, removed, assets.length);
}

function abort_(ss, msg) {
  log_(ss, 'ABORTED', msg, '', '', '', '');
  notify_(msg);
}

/* ---------- reading the source (by header name) ---------- */

function norm_(s) { return String(s).trim().toLowerCase().replace(/\s+/g, ' '); }
function str_(v) { return (v === null || v === undefined) ? '' : String(v).trim(); }
function clean_(s) { return (s === '?') ? '' : s; }

function readSource_(src) {
  const rows = [], problems = [];
  const tabs = [{ name: MACHINE_TAB, machine: true }].concat(PART_TABS.map(function (n) { return { name: n, machine: false }; }));
  tabs.forEach(function (t) {
    const sh = src.getSheetByName(t.name);
    if (!sh) { problems.push('missing tab: ' + t.name); return; }
    const data = sh.getDataRange().getValues();
    if (!data.length) return;
    const H = {};
    data[0].forEach(function (h, i) { H[norm_(h)] = i; });
    const spec = t.machine ? {
      id: ['No. aset'], cat: ['Tipe mesin'], typ: ['Sub-tipe'], nama: ['Nama, merk, tipe'],
      yearserial: ['Tahun dan no. seri'], country: ['Negara pembuat'], spec: ['Spesifikasi utama'],
      loc: ['Lokasi'], cond: ['Kondisi'], docs: ['Dokumen dan riwayat'], status: ['Status kepemilikan'],
      photo: ['Link foto'], notes: ['Catatan']
    } : {
      id: ['No. aset'], cat: ['Kategori'], typ: ['Jenis'], nama: ['Nama, merk, tipe, part number', 'Nama, merk, tipe'],
      spec: ['Ukuran dan spesifikasi'], loc: ['Lokasi'], cond: ['Kondisi'], docs: ['Dokumen'],
      status: ['Status kepemilikan'], photo: ['Link foto'], notes: ['Catatan'],
      qty: ['Jumlah dan satuan'], compat: ['Cocok untuk mesin']
    };
    const idx = {};
    Object.keys(spec).forEach(function (k) {
      idx[k] = -1;
      for (let i = 0; i < spec[k].length; i++) {
        const key = norm_(spec[k][i]);
        if (key in H) { idx[k] = H[key]; break; }
      }
    });
    const required = ['id', 'nama', 'loc', 'cond', 'status', 'notes', 'spec'];
    const miss = required.filter(function (k) { return idx[k] < 0; });
    if (miss.length) {
      problems.push(t.name + ': missing column(s) ' + miss.map(function (k) { return spec[k][0]; }).join(', '));
      return;
    }
    for (let r = 1; r < data.length; r++) {
      const row = data[r];
      const get = function (k) { return idx[k] >= 0 ? str_(row[idx[k]]) : ''; };
      const id = get('id');
      if (!/^[A-Z]{2,5}-[A-Z]{3}-\d+$/.test(id)) continue;   // skips blank rows and the "contoh format" example row
      rows.push({
        machine: t.machine, grp: t.name, id: id, cat: get('cat'), typ: get('typ'), nama: get('nama'),
        yearserial: get('yearserial'), country: get('country'), spec: get('spec'), loc: get('loc'),
        cond: get('cond'), docs: get('docs'), status: get('status'), photo: get('photo'), notes: get('notes'),
        qty: get('qty'), compat: get('compat')
      });
    }
  });
  return { rows: rows, problems: problems };
}

/* ---------- cleaning rules ---------- */

function locationCode_(s) {
  const t = s.toLowerCase();
  if (!t) return '';
  if (/halaman|luar/.test(t)) return 'LUAR-GUDANG';
  if (/tangga/.test(t)) return 'TANGGA-KANTOR';
  if (/depan kantor|depan kanan ruangan kantor/.test(t)) return 'DEPAN-KANTOR';
  if (/gudang bagian depan|gudang depan/.test(t)) return 'GD-DEPAN';
  if (/dalam/.test(t)) return 'GD-DALAM';
  return '';
}

function readiness_(s) {
  const t = s.toLowerCase();
  if (!t) return '';
  if (/rusak/.test(t)) return 'Rusak';
  if (/belum siap|belum ready|tidak ready|tahap|dalam proses|belum selesai/.test(t)) return 'Belum siap';
  if (/ready|siap/.test(t)) return 'Ready';
  if (/belum dilakukan pengecekan|perlu dicek|^\?$/.test(t)) return 'Belum dicek';
  return '';
}

function stage_(cond, readiness) {
  if (readiness !== 'Belum siap' && readiness !== 'Rusak') return '';
  const t = cond.toLowerCase();
  if (/pabrikasi/.test(t)) return 'Pabrikasi';
  if (/menunggu cek/.test(t)) return 'Menunggu cek';
  if (/perbaikan/.test(t)) return 'Perbaikan';
  if (/rekondisi/.test(t)) return 'Rekondisi';
  if (/hydrotest/.test(t)) return 'Hydrotest';
  return '';
}

function complete_(cond) {
  const t = cond.toLowerCase();
  if (/tidak lengkap|belum lengkap/.test(t)) return 0;
  if (/lengkap/.test(t)) return 1;
  return '';
}

function owner_(s) { return /dagangan/i.test(s) ? 'Dagangan' : ''; }

function yearSerial_(s) {
  let year = '', serial = '';
  let m = s.match(/^ ?([0-9]{4})/);
  if (m) year = Number(m[1]);
  m = s.match(/\/ *(.*)$/);
  if (m) {
    serial = m[1].replace(/ *\(.*\)/, '').trim();
    if (serial === '?') serial = '';
  }
  return { year: year, serial: serial };
}

function country_(s) {
  const x = s.replace(/ *\(.*$/, '').trim();
  if (!x || /[:;?]/.test(x)) return '';
  return x;
}

function qty_(s) {
  const m = s.match(/^ ?([0-9]+) ?(unit|pcs|buah|set|batang|lembar|biji|pasang)/i);
  return m ? { qty: Number(m[1]), unit: m[2].toLowerCase() } : { qty: '', unit: '' };
}

function oldId_(notes) {
  const m = notes.match(/Nomor lama: ?([^ ;.,)]+)/);
  return m ? m[1] : '';
}

function num_(s) {
  const n = Number(String(s).replace(',', '.'));
  return isNaN(n) ? '' : n;
}

function steam_(spec, cat) {
  if (cat !== 'Boiler') return '';
  const m = spec.match(/Kapasitas uap: ([0-9,.]+) ton\/jam/) || spec.match(/uap maks\.? ([0-9,.]+) t\/h/i);
  return m ? num_(m[1]) : '';
}

function pressure_(spec) {
  let m = spec.match(/tekanan[a-z ]{0,12}maks\.? ([0-9,]+) bar/i);
  if (m) return num_(m[1]);
  m = spec.match(/tekanan[a-z ]{0,12}maks\.? ([0-9,]+) kg\/cm/i);
  if (m) {
    const n = num_(m[1]);
    return n === '' ? '' : Math.round(n * 98) / 100;
  }
  return '';
}

function fuel_(spec) {
  const m = spec.match(/bahan bakar ([^;]*)/i);
  const s = m ? m[1].toLowerCase() : '';
  if (!s) return '';
  const hits = [/batu bara/, /biomassa/, /solar/, /gas|lpg/, /listrik/].filter(function (re) { return re.test(s); }).length;
  if (hits > 1) return 'multi';
  if (/batu bara/.test(s)) return 'Batu bara';
  if (/biomassa/.test(s)) return 'Biomassa';
  if (/solar/.test(s)) return 'Solar';
  if (/gas|lpg/.test(s)) return 'Gas';
  if (/listrik/.test(s)) return 'Listrik';
  return '';
}

function sizeInch_(spec, grp) {
  if (grp === 'Storage') return '';
  if (/[0-9] ?inci.*[0-9] ?(inci|inch)/i.test(spec)) return '';
  const m = spec.match(/(?:^|[^0-9\/.,])([0-9]+(?:[,.][0-9]+)?) ?(?:inci|inch|in)(?:[^a-z]|$)/i);
  return m ? num_(m[1]) : '';
}

// Motor power in kW. Uses the "Motor:" part of the text when there is one. HP is converted only
// when the text gives no kW figure. Returns '' when unknown (never guessed).
function powerKw_(spec, typ) {
  let seg = spec;
  const mi = spec.search(/motor ?:/i);
  if (mi >= 0) {
    seg = spec.slice(mi).replace(/^motor ?:/i, '');
  } else if (/pompa/i.test(typ)) {
    const f = spec.match(/motor[^.;:]{0,25}?([0-9]+(?:,[0-9]+)?) ?(kw|hp)\b/i);
    if (!f) return '';
    seg = f[0].replace(/^motor/i, '');
  }
  let m = seg.match(/([0-9]+(?:,[0-9]+)?) sampai ([0-9]+(?:,[0-9]+)?) ?kw/i);
  if (m) return Math.max(num_(m[1]), num_(m[2]));
  m = seg.match(/(?:^|[^0-9a-z,.])([0-9]+(?:[.,][0-9]+)?) ?(kw|hp)\b/i);
  if (!m) return '';
  const v = num_(m[1]);
  if (v === '') return '';
  if (m[2].toLowerCase() === 'kw') return v;
  const after = seg.slice(m.index + m[0].length);
  const k = after.match(/^[^;]{0,40}?sekitar ([0-9]+(?:,[0-9]+)?) ?kw/i);
  if (k) return num_(k[1]);
  return Math.round(v * 0.746 * 10) / 10;
}

function inchAfter_(spec, word) {
  const m = spec.match(new RegExp(word + ' ([0-9]+(?:,[0-9]+)?) ?(?:in|inci|inch)\\b', 'i'));
  return m ? num_(m[1]) : '';
}

function flowM3h_(spec) {
  const m = spec.match(/([0-9]+(?:[.,][0-9]+)?) ?m(?:3|³) ?\/ ?(?:jam|h)\b/i);
  return m ? num_(m[1]) : '';
}

function headM_(spec) {
  let m = spec.match(/head(?: total)? ?(?:sekitar |terbaca |kira-kira )?([0-9]+(?:[.,][0-9]+)?)(?: ?[-–] ?[0-9]+)? ?m\b/i) ||
          spec.match(/\bH ([0-9]+(?:[.,][0-9]+)?) ?m\b/);
  if (m) return num_(m[1]);
  m = spec.match(/head ([0-9]+) ?ft ?\(sekitar ([0-9]+(?:,[0-9]+)?) ?m/i);
  return m ? num_(m[2]) : '';
}

function partNumber_(nama) {
  const m = nama.match(/(?:part number|p\/n|part no\.?) ?:? ?([A-Za-z0-9.\/-]+)/i);
  return m ? m[1] : '';
}

/* ---------- overrides, flags, diff ---------- */

function applyOverrides_(ss, byId) {
  const warnings = [];
  let sh = ss.getSheetByName('overrides');
  if (!sh) {
    sh = ss.insertSheet('overrides');
    sh.getRange(1, 1, 1, 3).setValues([['asset_id', 'field', 'value']]);
    sh.setFrozenRows(1);
    return warnings;
  }
  const data = sh.getDataRange().getValues();
  if (!data.length) return warnings;
  const H = {};
  data[0].forEach(function (h, i) { H[norm_(h)] = i; });
  if (!('asset_id' in H && 'field' in H && 'value' in H)) {
    warnings.push('overrides: header row must contain asset_id, field, value');
    return warnings;
  }
  for (let i = 1; i < data.length; i++) {
    const id = str_(data[i][H.asset_id]), field = str_(data[i][H.field]), val = data[i][H.value];
    if (!id && !field) continue;
    const row = byId[id];
    if (!row) { warnings.push('override row ' + (i + 1) + ': ' + id + ' not in source (stale?)'); continue; }
    const col = ASSET_COLS.filter(function (c) { return c[0] === field; })[0];
    if (!col || field === 'asset_id' || field === 'is_active' || field === 'last_seen' || field === 'review_flags') {
      warnings.push('override row ' + (i + 1) + ': cannot set field "' + field + '"');
      continue;
    }
    if (col[1] === 'num') row[field] = (str_(val) === '') ? '' : num_(val);
    else row[field] = str_(val);
  }
  return warnings;
}

function buildFlags_(assets, raw) {
  let flagged = 0;
  assets.forEach(function (a) {
    const f = [];
    if (a.readiness === '') f.push('readiness');
    if (a.location_code === '') f.push('location_code');
    if (a.owner_status === '') f.push('owner_status');
    if (a.qty === '') f.push('qty');
    if (a.source_group === MACHINE_TAB && a.category === 'Boiler') {
      if (a.steam_capacity_tph === '') f.push('steam_capacity_tph');
      if (a.fuel === '') f.push('fuel');
    }
    if (a.source_group !== MACHINE_TAB && a.source_group !== 'Storage' && a.size_inch === '' && /inci/i.test(raw[a.asset_id].spec)) {
      f.push('size_inch');
    }
    if (a.source_group === 'Motor & Pompa') {
      const sp = raw[a.asset_id].spec;
      if (a.power_kw === '' && /[0-9] ?(kw|hp)\b/i.test(sp)) f.push('power_kw');
      if (a.flow_m3h === '' && /m(3|\u00b3) ?\/ ?(jam|h)\b/i.test(sp)) f.push('flow_m3h');
    }
    a.review_flags = f.join('; ');
    if (f.length) flagged++;
  });
  return flagged;
}

function sig_(a) {
  return ASSET_COLS.filter(function (c) { return c[0] !== 'is_active' && c[0] !== 'last_seen'; })
    .map(function (c) { return String(a[c[0]] === undefined || a[c[0]] === null ? '' : a[c[0]]); }).join('\u0001');
}

/* ---------- sheet I/O ---------- */

function readTable_(sh) {
  if (!sh) return [];
  const v = sh.getDataRange().getValues();
  if (v.length < 2) return [];
  const head = v[0];
  const out = [];
  for (let r = 1; r < v.length; r++) {
    if (v[r][0] === '' || v[r][0] === null) continue;
    const o = {};
    head.forEach(function (h, i) { o[h] = v[r][i]; });
    out.push(o);
  }
  return out;
}

function write_(ss, name, cols, rows) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear();                                   // content and formats, so old column types never linger
  sh.getRange(1, 1, 1, cols.length).setValues([cols.map(function (c) { return c[0]; })]);
  const maxRows = Math.max(sh.getMaxRows() - 1, 1);
  cols.forEach(function (c, j) {
    if (c[1] === 'text') sh.getRange(2, j + 1, maxRows, 1).setNumberFormat('@');
  });
  if (rows.length) {
    const data = rows.map(function (o) {
      return cols.map(function (c) { const v = o[c[0]]; return (v === undefined || v === null) ? '' : v; });
    });
    if (sh.getMaxRows() < data.length + 1) sh.insertRowsAfter(sh.getMaxRows(), data.length + 1 - sh.getMaxRows());
    sh.getRange(2, 1, data.length, cols.length).setValues(data);
  }
  sh.setFrozenRows(1);
}

function log_(ss, status, message, added, changed, removed, rows) {
  let sh = ss.getSheetByName('log');
  if (!sh) {
    sh = ss.insertSheet('log');
    sh.getRange(1, 1, 1, 7).setValues([['time', 'status', 'message', 'added', 'changed', 'removed', 'active_rows']]);
    sh.setFrozenRows(1);
  }
  sh.appendRow([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'), status, message, added, changed, removed, rows]);
}

function notify_(msg) {
  if (!NOTIFY_EMAIL) return;
  MailApp.sendEmail(NOTIFY_EMAIL, 'Inventory sync', msg);
}
