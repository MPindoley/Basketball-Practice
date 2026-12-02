// Self-check: every drill has a diagram that builds, and every frame stays on the board.
// Run: node tools/check.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const load = f => fs.readFileSync(path.join(root, f), 'utf8');

global.Court = eval(load('js/court.js') + ';Court');
eval(load('js/data.js') + ';global.DATA = DATA');
eval(load('js/drills-college.js'));
eval(load('js/plays.js'));
eval(load('js/sets.js'));
eval(load('js/program.js'));
global.DIAGRAMS = {};
for (const f of fs.readdirSync(path.join(root, 'js')).filter(f => /^diagrams-\d+\.js$/.test(f)).sort()) {
  eval(load('js/' + f).replace('const DIAGRAMS = {};', ''));
}

let errors = 0;
const fail = msg => { errors++; console.error('✗ ' + msg); };
const ids = new Set(DATA.drills.map(d => d.id));
for (const id of ids) if (!DIAGRAMS[id]) fail(`${id}: no diagram`);
for (const id of Object.keys(DIAGRAMS)) if (!ids.has(id)) fail(`${id}: diagram for a drill that is not in the library`);

for (const [id, dg] of Object.entries(DIAGRAMS)) {
  let model;
  try { model = Court.build({ ...dg, id }); } catch (e) { fail(e.message); continue; }
  if (!model.steps.length) fail(`${id}: no steps`);
  if (dg.t && (dg.t.length !== dg.s.length || dg.t.some(st => !st.every(r => r.length === 2 && r[1].length <= 220)))) fail(`${id}: t needs one list of [player, thought] per step, each 220 characters or less`);
  if (Court.stills({ ...dg, id }).length !== model.steps.length) fail(`${id}: play sheet stills do not match the steps`);
  const H = model.full ? 94 : 47;
  model.steps.forEach((st, si) => {
    if (!st.text || st.text.length > 170) fail(`${id} step ${si + 1}: caption missing or too long (${st.text.length})`);
    for (let t = 0; t <= st.dur + 0.01; t += 0.1) {
      const fr = Court.frame(model, si, t);
      for (const [p, [x, y]] of Object.entries(fr.pos)) {
        if (!isFinite(x) || !isFinite(y)) { fail(`${id} step ${si + 1}: ${p} position is not a number`); return; }
        if (x < -27.5 || x > 27.5 || y < -4.5 || y > H + 4.5) { fail(`${id} step ${si + 1}: ${p} leaves the board at (${x.toFixed(1)}, ${y.toFixed(1)})`); return; }
      }
    }
  });
  // two markers parked on the same spot read as one player
  const start = model.steps[0] ? model.steps[0].start.pos : {};
  const list = Object.entries(start);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const [a, p] = list[i], [b, q] = list[j];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 2.2) fail(`${id}: ${a} and ${b} start on top of each other`);
  }
}

// ---------- the play editor's line clean-up (Court.simplify) ----------
{
  const L = Court.simplify([[0, 0], [1, 0.1], [2, -0.1], [3, 0.1], [4, 0], [4.1, 1], [3.9, 2], [4, 3]], 47);
  if (!L || L.length !== 3) fail(`simplify: a wobbly L-shape should keep 3 points, kept ${L && L.length}`);
  if (Court.simplify([[0, 0], [0.5, 0.3]], 47) !== null) fail('simplify: a tap is not a move');
  const wig = Array.from({ length: 300 }, (_, i) => [Math.cos(i / 60) * 15 + Math.sin(i * 7) * 0.4, Math.sin(i / 60) * 15 + 20]);
  const W = Court.simplify(wig, 47);
  if (!W || W.length > 6) fail(`simplify: a long wiggly curve should keep at most 6 points, kept ${W && W.length}`);
  const O = Court.simplify([[0, 30], [40, 60]], 47);
  if (O[1][0] !== 25 || O[1][1] !== 50) fail('simplify: points stay on the board');
}

// ---------- the Lake program (js/program.js) ----------
const P = DATA.program;
for (const id of P.missing) fail(`program.js patches ${id}, which is not in the library`);
const refs = [];
const walk = (o, where) => {
  if (Array.isArray(o)) o.forEach(x => walk(x, where));
  else if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      if (k === 'drills' && Array.isArray(v)) v.forEach(id => refs.push([id, where]));
      else if (k === 'play' && typeof v === 'string') refs.push([v, where]);
      else walk(v, where);
    }
  }
};
walk(P, 'program notes'); walk(DATA.defense, 'defense notes'); walk(DATA.plays, 'offense notes'); walk(DATA.positions, 'guards & posts notes');
DATA.templates.forEach(t => t.items.forEach(id => refs.push([id, `template "${t.name}"`])));
DATA.drills.forEach(d => (d.drills || []).forEach(id => refs.push([id, d.id])));
refs.push([P.switchDrill, 'switch reads']);
for (const [id, where] of refs) if (!ids.has(id)) fail(`${where} links ${id}, which is not in the library`);

const BOOKCATS = new Set(DATA.groups.find(g => g.id === 'plays').cats);
for (const d of DATA.drills) {
  if (BOOKCATS.has(d.cat)) {
    if (!P.LADDER.includes(d.from)) fail(`${d.id}: from must be one of ${P.LADDER.join(', ')}`);
    if (d.cat === 'PL' && !P.TYPES.includes(d.type)) fail(`${d.id}: type must be one of ${P.TYPES.join(', ')}`);
  }
  if (d.to && P.LADDER.indexOf(d.to) < P.LADDER.indexOf(d.from)) fail(`${d.id}: to must be one of ${P.LADDER.join(', ')}, at or above from`);
  for (const v of d.values || []) if (!P.VALUES.includes(v)) fail(`${d.id}: "${v}" is not one of the six values`);
  if (d.candidate) for (const team of P.LADDER) if (DATA.runsHere(d, team, {})) fail(`${d.id}: a candidate is in Our Package without the coach switching it on`);
}
for (const t of DATA.templates) { // every practice runs 2 hours
  const ids = t.items.map(id => DATA.drills.find(d => d.id === id));
  if (ids.some(d => !d)) fail(`${t.id}: unknown drill in items`);
  else if (ids.reduce((a, d) => a + d.min, 0) !== 120) fail(`${t.id} ${t.name}: ${ids.reduce((a, d) => a + d.min, 0)} min, not 120`);
}
{ // to: an 8th-grade-only item runs at 8th, not at 7th or Freshman
  const only8 = { from: '8', to: '8' };
  if (!DATA.runsHere(only8, '8', {}) || DATA.runsHere(only8, '7', {}) || DATA.runsHere(only8, 'F', {})) fail('runsHere: from/to should limit an item to 8th grade');
}
for (const c of P.calls) if (!P.LADDER.includes(P.fromOf(c))) fail(`call ${c.code}: from must be one of ${P.LADDER.join(', ')}`);
for (let i = 1; i <= 11; i++) {
  const d = DATA.drills.find(x => x.id === 'PL-' + String(i).padStart(2, '0'));
  if (!d || P.LADDER.indexOf(d.from) > P.LADDER.indexOf('8')) fail(`PL-${String(i).padStart(2, '0')}: the Base 10 run at 8th grade or lower`);
}
const decodes = { 1: ['man'], 0: ['soft man'], 13: ['man run and jump', 'three-quarter court'], 14: ['centerfield', 'full court'],
  231: ['2-1-2 trap', 'three-quarter court', 'man'], 342: ['1-2-2 trap', 'full court', '2-3 zone'] };
for (const [code, want] of Object.entries(decodes)) {
  const got = (DATA.decodeCall(code) || '').toLowerCase();
  for (const w of want) if (!got.includes(w)) fail(`decodeCall("${code}") should mention "${w}" (got "${got}")`);
}
if (DATA.decodeCall('999') !== null) fail('decodeCall("999") should be null');
console.log(errors ? `\n${errors} problem(s)` : `All ${Object.keys(DIAGRAMS).length} diagrams OK`);
process.exit(errors ? 1 : 0);
