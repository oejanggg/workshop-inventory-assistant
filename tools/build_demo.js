// Builds docs/demo.html: the real Index.html + the real Search.gs logic, running in the browser
// on the fictional sample data. Used for GitHub Pages. Usage: node tools/build_demo.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'apps-script/Index.html'), 'utf8');
const search = fs.readFileSync(path.join(root, 'apps-script/Search.gs'), 'utf8');
const csv = fs.readFileSync(path.join(root, 'sample-data/assets_sample.csv'), 'utf8').trim().split(/\r?\n/);
const head = csv[0].split(',');
const rows = csv.slice(1).map(l => { const v = l.split(','); const o = {}; head.forEach((h, i) => { o[h] = v[i] === undefined ? '' : v[i]; }); return o; });

const shim = `
<script>
/* ---- demo shim: replaces Google-only pieces so the page runs on any static host ---- */
try { localStorage.setItem('inv_pass', 'demo'); } catch (e) {}
</script>
<script>
${search}
var DEMO_ROWS = ${JSON.stringify(rows)};
function loadRows_() { return DEMO_ROWS.filter(function (r) { return Number(r.is_active) === 1; }); }
function checkPass_(p) { return String(p || '') === 'demo' ? null : { ok: false, error: 'Demo passcode is: demo' }; }
var google = { script: { run: (function () {
  function mk(ok, bad) { return {
    withSuccessHandler: function (f) { return mk(f, bad); },
    withFailureHandler: function (f) { return mk(ok, f); },
    search: function (q, p, f) { setTimeout(function () { ok(search(q, p, f)); }, 120); },
    stats: function (p) { setTimeout(function () { ok(stats(p)); }, 120); }
  }; }
  return mk(function () {}, function () {});
})() } };
</script>`;
const banner = '<div style="background:#FAEEDA;color:#412402;padding:8px 12px;font:14px Arial;border-radius:8px;margin-bottom:10px">Demo with <b>fictional sample data</b>. Passcode: <b>demo</b>. Runs entirely in your browser.</div>';
let out = html.replace('<body>', '<body>\n' + banner).replace('<script>', shim + '\n<script>');
fs.writeFileSync(path.join(root, 'docs/demo.html'), out);
console.log('wrote docs/demo.html', out.length, 'bytes');
