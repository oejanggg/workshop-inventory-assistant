/**
 * Employee search page (web app). Read-only. Reads the clean "assets" sheet.
 *
 * Setup: Project Settings (gear) > Script properties > Add script property:
 *   PASSCODE = <the passcode you give employees>
 * Deploy > New deployment > Web app > Execute as: Me > Who has access: Anyone.
 *
 * The page only ever receives the fields listed in toResult_(). Perkiraan nilai is not in "assets".
 */

const WORKBOOK_ID = 'YOUR_CLEAN_WORKBOOK_ID';   // the "DB-ready" workbook the sync writes to
const ASSETS_SHEET = 'assets';
const MAX_RESULTS = 40;
const MAX_FAILS = 15;        // wrong passcodes allowed per window (all users together)
const FAIL_WINDOW_S = 600;   // 10 minutes

const FIELD_WEIGHTS = [
  ['asset_id', 6], ['old_id', 6], ['name', 5], ['part_number', 5], ['type', 4], ['category', 3],
  ['compatible_with', 2], ['location_code', 2], ['fuel', 2], ['source_group', 1], ['spec_text', 1]
];

const SYNONYMS = {
  valve: ['valve', 'katup'], katup: ['katup', 'valve'],
  pompa: ['pompa', 'pump'], pump: ['pump', 'pompa'],
  pipa: ['pipa', 'pipe', 'piping'], pipe: ['pipe', 'pipa', 'piping'], piping: ['piping', 'pipa', 'pipe'],
  tangki: ['tangki', 'tank', 'storage'], tank: ['tank', 'tangki', 'storage'],
  motor: ['motor', 'dinamo'], dinamo: ['dinamo', 'motor']
};

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Cari barang')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Called by the page. */
function search(query, passcode, filters) {
  const gate = checkPass_(passcode);
  if (gate) return gate;
  filters = filters || {};
  const q = String(query || '').trim();
  if (!q && !filters.readiness && !filters.group && !filters.category && !filters.location) {
    return { ok: true, total: 0, shown: 0, results: [], hint: 'Ketik kata kunci, misalnya: valve 4 inci' };
  }
  const rows = loadRows_();
  const out = runSearch_(rows, q, filters);
  return { ok: true, total: out.total, shown: out.results.length, results: out.results };
}

function checkPass_(passcode) {
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('fails') || 0);
  if (fails >= MAX_FAILS) return { ok: false, error: 'Terlalu banyak percobaan. Coba lagi 10 menit lagi.' };
  const real = PropertiesService.getScriptProperties().getProperty('PASSCODE');
  if (!real) return { ok: false, error: 'Passcode belum diatur oleh admin.' };
  if (String(passcode || '') !== real) {
    cache.put('fails', String(fails + 1), FAIL_WINDOW_S);
    return { ok: false, error: 'Passcode salah.' };
  }
  return null;
}

function loadRows_() {
  const sh = SpreadsheetApp.openById(WORKBOOK_ID).getSheetByName(ASSETS_SHEET);
  const v = sh.getDataRange().getValues();
  if (v.length < 2) return [];
  const H = {};
  v[0].forEach(function (h, i) { H[String(h)] = i; });
  const rows = [];
  for (let r = 1; r < v.length; r++) {
    const o = {};
    Object.keys(H).forEach(function (k) { o[k] = v[r][H[k]]; });
    if (!o.asset_id) continue;
    if (Number(o.is_active) !== 1) continue;
    rows.push(o);
  }
  return rows;
}


/* ---------- dashboard statistics (counts only, no money) ---------- */

const GROUP_ORDER = ['Mesin Besar', 'Valve & Piping', 'Motor & Pompa', 'Kelistrikan', 'Storage', 'Utilitas'];

/** Called by the page. */
function stats(passcode) {
  const gate = checkPass_(passcode);
  if (gate) return gate;
  const out = buildStats_(loadRows_());
  out.ok = true;
  return out;
}

function rdy_(r) {
  const x = String(r.readiness || '');
  return (x === 'Ready' || x === 'Belum siap' || x === 'Rusak') ? x : 'Belum dicek';
}

function tally_(arr, order) {
  const m = {};
  arr.forEach(function (k) { m[k] = (m[k] || 0) + 1; });
  const keys = order || Object.keys(m).sort(function (a, b) { return m[b] - m[a] || (a < b ? -1 : 1); });
  return keys.filter(function (k) { return m[k]; }).map(function (k) { return { label: k, count: m[k] }; });
}

function has_(v) { return v !== '' && v !== null && v !== undefined && !isNaN(Number(v)); }

function buildStats_(rows) {
  const out = { total: rows.length, readiness: { 'Ready': 0, 'Belum siap': 0, 'Rusak': 0, 'Belum dicek': 0 } };
  let review = 0;
  rows.forEach(function (r) { out.readiness[rdy_(r)]++; if (String(r.review_flags || '')) review++; });
  out.review = review;

  out.groups = GROUP_ORDER.map(function (g) {
    const o = { name: g, count: 0, 'Ready': 0, 'Belum siap': 0, 'Rusak': 0, 'Belum dicek': 0 };
    rows.forEach(function (r) { if (r.source_group === g) { o.count++; o[rdy_(r)]++; } });
    return o;
  });

  const mach = rows.filter(function (r) { return r.source_group === 'Mesin Besar'; });
  out.machineCats = tally_(mach.map(function (r) { return String(r.category || 'Lainnya'); }));

  const boil = mach.filter(function (r) { return r.category === 'Boiler'; });
  out.boilerCap = tally_(boil.map(function (r) {
    if (!has_(r.steam_capacity_tph)) return 'Belum diketahui';
    const v = Number(r.steam_capacity_tph);
    return v < 1 ? 'Kurang dari 1 ton/jam' : v <= 2 ? '1 sampai 2 ton/jam' : v <= 5 ? 'Di atas 2 sampai 5 ton/jam' : v <= 10 ? 'Di atas 5 sampai 10 ton/jam' : 'Di atas 10 ton/jam';
  }), ['Kurang dari 1 ton/jam', '1 sampai 2 ton/jam', 'Di atas 2 sampai 5 ton/jam', 'Di atas 5 sampai 10 ton/jam', 'Di atas 10 ton/jam', 'Belum diketahui']);
  out.boilerFuel = tally_(boil.map(function (r) { return r.fuel === 'multi' ? 'Lebih dari satu jenis' : (r.fuel || 'Belum diketahui'); }));

  const mp = rows.filter(function (r) { return r.source_group === 'Motor & Pompa'; });
  out.motorKinds = tally_(mp.map(function (r) {
    const t = String(r.type || '');
    return /pompa/i.test(t) ? 'Pompa' : (/gearbox|reducer/i.test(t) && !/motor/i.test(t)) ? 'Gearbox' : 'Motor';
  }), ['Motor', 'Pompa', 'Gearbox']);
  const motors = mp.filter(function (r) { const t = String(r.type || ''); return /motor/i.test(t) && !/pompa/i.test(t); });
  const PL = ['Sampai 2,2 kW', '3 sampai 7,5 kW', '11 sampai 22 kW', '30 sampai 55 kW', 'Di atas 55 kW', 'Daya belum diketahui'];
  out.motorPower = tally_(motors.map(function (r) {
    if (!has_(r.power_kw)) return PL[5];
    const v = Number(r.power_kw);
    return v <= 2.2 ? PL[0] : v <= 7.5 ? PL[1] : v <= 22 ? PL[2] : v <= 55 ? PL[3] : PL[4];
  }), PL);

  const vp = rows.filter(function (r) { return r.source_group === 'Valve & Piping'; });
  const SL = ['1 inci atau kurang', '1,5 sampai 3 inci', '4 sampai 6 inci', '8 sampai 12 inci', 'Di atas 12 inci', 'Ukuran belum diketahui'];
  out.valveSizes = tally_(vp.map(function (r) {
    if (!has_(r.size_inch)) return SL[5];
    const v = Number(r.size_inch);
    return v <= 1 ? SL[0] : v <= 3 ? SL[1] : v <= 6 ? SL[2] : v <= 12 ? SL[3] : SL[4];
  }), SL);
  out.valveTypes = tally_(vp.map(function (r) { return String(r.type || 'Lainnya'); })).slice(0, 8);

  out.locations = tally_(rows.map(function (r) { return r.location_code ? String(r.location_code) : 'Lokasi belum diketahui'; }));
  return out;
}

/* ---------- search core (pure, testable) ---------- */

function words_(s) {
  return String(s === null || s === undefined ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
}

function numOf_(x) { return Number(String(x).replace(',', '.')); }

// Pulls typed measurements out of the query ("55 kw", "2 ton", "inlet 3", "45 m3/jam", "head 30").
// Each match is removed from the text, so what is left becomes normal search words.
function parseQuery_(q) {
  const f = { sizes: [] };
  let rest = ' ' + q + ' ';
  function take(re, fn) {
    rest = rest.replace(re, function () { fn.apply(null, arguments); return ' '; });
  }
  take(/(?:inlet|isap|suction)\s*(\d+(?:[.,]\d+)?)\s*(?:inci|inch|in|")?(?![a-z0-9])/i, function (m, n) { f.inlet = numOf_(n); });
  take(/(?:outlet|keluar|discharge)\s*(\d+(?:[.,]\d+)?)\s*(?:inci|inch|in|")?(?![a-z0-9])/i, function (m, n) { f.outlet = numOf_(n); });
  take(/(\d+(?:[.,]\d+)?)\s*(?:m3|m³)\s*(?:\/|per)?\s*(?:jam|h)(?![a-z])/i, function (m, n) { f.flow = numOf_(n); });
  take(/(?:head|tinggi)\s*(\d+(?:[.,]\d+)?)\s*(?:m|meter)?(?![a-z0-9])/i, function (m, n) { f.head = numOf_(n); });
  take(/(\d+(?:[.,]\d+)?)\s*(?:ton\s*\/\s*(?:jam|h)|t\s*\/\s*(?:jam|h)|tph|ton)(?![a-z])/i, function (m, n) { f.steam = numOf_(n); });
  take(/(\d+(?:[.,]\d+)?)\s*(kw|hp|pk)(?![a-z])/i, function (m, n, u) {
    f.powerKw = /kw/i.test(u) ? numOf_(n) : numOf_(n) * 0.746;
  });
  take(/(\d+(?:[.,]\d+)?)\s*(?:inci|inch|in|")(?![a-z])/gi, function (m, n) { f.sizes.push(numOf_(n)); });
  f.tokens = words_(rest).map(function (t) { return SYNONYMS[t] || [t]; });
  return f;
}

function near_(have, want, tol) {
  if (have === '' || have === null || have === undefined) return false;
  const h = Number(have);
  return !isNaN(h) && Math.abs(h - want) <= want * tol + 1e-9;
}

function runSearch_(rows, q, filters) {
  const pq = parseQuery_(q);
  const scored = [];
  rows.forEach(function (row) {
    if (filters.readiness && row.readiness !== filters.readiness) return;
    if (filters.group && row.source_group !== filters.group) return;
    if (filters.category && row.category !== filters.category) return;
    if (filters.location && row.location_code !== filters.location) return;
    if (pq.sizes.length && Number(row.size_inch) !== pq.sizes[0]) return;
    let bonus = 0;
    if (pq.powerKw !== undefined) { if (!near_(row.power_kw, pq.powerKw, 0.04)) return; bonus += 3; }
    if (pq.steam !== undefined) { if (!near_(row.steam_capacity_tph, pq.steam, 0.001)) return; bonus += 3; }
    if (pq.flow !== undefined) { if (!near_(row.flow_m3h, pq.flow, 0.05)) return; bonus += 3; }
    if (pq.head !== undefined) { if (!near_(row.head_m, pq.head, 0.05)) return; bonus += 3; }
    if (pq.inlet !== undefined) { if (!near_(row.pump_inlet_in, pq.inlet, 0.001)) return; bonus += 3; }
    if (pq.outlet !== undefined) { if (!near_(row.pump_outlet_in, pq.outlet, 0.001)) return; bonus += 3; }
    const fw = FIELD_WEIGHTS.map(function (f) {
      const text = String(row[f[0]] === undefined || row[f[0]] === null ? '' : row[f[0]]).toLowerCase();
      return { w: f[1], text: text, words: words_(text) };
    });
    let total = (pq.sizes.length ? 3 : 0) + bonus;
    for (let i = 0; i < pq.tokens.length; i++) {
      const alts = pq.tokens[i];
      let best = 0;
      for (let j = 0; j < fw.length; j++) {
        for (let k = 0; k < alts.length; k++) {
          const a = alts[k];
          let s = 0;
          if (/^\d+$/.test(a)) {
            if (fw[j].words.indexOf(a) >= 0) s = fw[j].w;
          } else if (fw[j].words.some(function (w) { return w.indexOf(a) === 0; })) {
            s = fw[j].w;
          } else if (a.length >= 4 && fw[j].text.indexOf(a) >= 0) {
            s = fw[j].w * 0.5;
          }
          if (s > best) best = s;
        }
      }
      if (best === 0) return;          // every word must match something
      total += best;
    }
    scored.push({ row: row, score: total });
  });
  scored.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    const ra = a.row.readiness === 'Ready' ? 0 : 1, rb = b.row.readiness === 'Ready' ? 0 : 1;
    if (ra !== rb) return ra - rb;
    return String(a.row.asset_id) < String(b.row.asset_id) ? -1 : 1;
  });
  return {
    total: scored.length,
    results: scored.slice(0, MAX_RESULTS).map(function (s) { return toResult_(s.row); })
  };
}

function toResult_(r) {
  const photo = String(r.photo_url || '');
  const spec = String(r.spec_text || '');
  return {
    id: String(r.asset_id),
    name: String(r.name || ''),
    group: String(r.source_group || ''),
    type: String(r.type || ''),
    location: String(r.location_code || ''),
    readiness: String(r.readiness || ''),
    stage: String(r.stage || ''),
    qty: (r.qty === '' || r.qty === null || r.qty === undefined) ? '' : (String(r.qty) + (r.unit ? ' ' + r.unit : '')),
    power: (r.power_kw === '' || r.power_kw === null || r.power_kw === undefined) ? '' : String(r.power_kw),
    inlet: (r.pump_inlet_in === '' || r.pump_inlet_in === undefined) ? '' : String(r.pump_inlet_in),
    outlet: (r.pump_outlet_in === '' || r.pump_outlet_in === undefined) ? '' : String(r.pump_outlet_in),
    flow: (r.flow_m3h === '' || r.flow_m3h === undefined) ? '' : String(r.flow_m3h),
    head: (r.head_m === '' || r.head_m === undefined) ? '' : String(r.head_m),
    size: (r.size_inch === '' || r.size_inch === null || r.size_inch === undefined) ? '' : String(r.size_inch),
    steam: (r.steam_capacity_tph === '' || r.steam_capacity_tph === undefined) ? '' : String(r.steam_capacity_tph),
    fuel: String(r.fuel || ''),
    photo: /^https:\/\/drive\.google\.com\//.test(photo) ? photo : '',
    spec: spec.length > 160 ? spec.slice(0, 157) + '...' : spec
  };
}
