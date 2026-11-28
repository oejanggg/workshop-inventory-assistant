// Runs the search + statistics logic on fake sample data. No Google account needed.
// Usage: node tests/search.test.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const code = fs.readFileSync(path.join(__dirname, '../apps-script/Search.gs'), 'utf8');
const S = new Function(code + ';return { runSearch_, buildStats_ };')();

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/); const head = lines[0].split(',');
  return lines.slice(1).map(l => { const v = l.split(','); const o = {}; head.forEach((h, i) => { o[h] = v[i] === undefined ? '' : v[i]; }); return o; });
}
const rows = parseCsv(fs.readFileSync(path.join(__dirname, '../sample-data/assets_sample.csv'), 'utf8'));
const ids = (q, f) => S.runSearch_(rows, q, f || {}).results.map(r => r.id);

// every hit for "valve 4 inci" must be a 4-inch valve
ids('valve 4 inci').forEach(id => assert.strictEqual(rows.find(r => r.asset_id === id).size_inch, '4'));
// 55 kW motors only (within 4%)
ids('motor 55 kw').forEach(id => assert.strictEqual(Number(rows.find(r => r.asset_id === id).power_kw), 55));
// HP and kW are interchangeable: 15 hp ~ 11 kW
assert(ids('15 hp').length > 0);
// pump inlet/outlet filter
ids('pompa inlet 3').forEach(id => assert.strictEqual(rows.find(r => r.asset_id === id).pump_inlet_in, '3'));
// boiler by steam capacity
ids('boiler 2 ton').forEach(id => assert.strictEqual(Number(rows.find(r => r.asset_id === id).steam_capacity_tph), 2));
// nonsense query returns nothing
assert.strictEqual(ids('qqqq').length, 0);
// stats add up
const st = S.buildStats_(rows);
assert.strictEqual(st.total, rows.length);
assert.strictEqual(Object.values(st.readiness).reduce((a, b) => a + b, 0), rows.length);
console.log('all search/stats checks passed on', rows.length, 'sample rows');
