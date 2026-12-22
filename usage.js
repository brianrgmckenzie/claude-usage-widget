const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(os.homedir(), '.claude', 'projects');
const HOUR = 3600e3;
const SESSION_MS = 5 * HOUR;
const cache = new Map();

function walk(dir, out = []) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

function parseFile(file, project) {
  const st = fs.statSync(file);
  const key = `${st.mtimeMs}:${st.size}`;
  const hit = cache.get(file);
  if (hit && hit.key === key) return hit.events;
  const events = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('"usage"')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const m = o.message;
    if (!m || !m.usage || !o.timestamp || m.model === '<synthetic>') continue;
    const u = m.usage;
    events.push({
      id: `${m.id || ''}:${o.requestId || ''}`,
      t: Date.parse(o.timestamp),
      model: m.model || 'unknown',
      project,
      inp: u.input_tokens || 0,
      out: u.output_tokens || 0,
      cw: u.cache_creation_input_tokens || 0,
      cr: u.cache_read_input_tokens || 0,
    });
    events[events.length - 1].cost = cost(events[events.length - 1]);
    events[events.length - 1].save = save(events[events.length - 1]);
  }
  cache.set(file, { key, events });
  return events;
}

const PRICES = [
  ['fable-5-2', 8, 40, 0.2], ['fable-5', 10, 50, 0.25],
  ['opus-5-5', 4, 20, 0.2], ['opus-5', 5, 25, 0.5], ['opus-4-8', 5, 25, 0.5], ['opus-4-7', 5, 25, 0.5], ['opus-4-6', 5, 25, 0.5], ['opus-4-5', 5, 25, 0.5], ['opus', 15, 75, 1.5],
  ['sonnet-5', 2, 10, 0.1],
  ['sonnet', 3, 15, 0.3],
  ['haiku-5', 0.1, 0.5, 0.01], ['haiku-4-5', 1, 5, 0.1], ['haiku', 0.8, 4, 0.08],
];
const price = (model) => PRICES.find((p) => model.includes(p[0])) || PRICES.find((p) => p[0] === 'sonnet');
const cost = (e) => {
  const [, i, o, r] = price(e.model);
  return (e.inp * i + e.out * o + e.cw * i * 1.25 + e.cr * r) / 1e6;
};
const save = (e) => { const [, i, , r] = price(e.model); return (e.cr * (i - r) - e.cw * i * 0.25) / 1e6; };
const weight = (e) => e.inp + e.out + e.cw;

function loadEvents() {
  const seen = new Set();
  const all = [];
  for (const file of walk(ROOT)) {
    const dirName = path.basename(path.dirname(file));
    const project = dirName.includes('scratch-workspaces') ? 'scratch' : dirName.replace(/^-Users-[^-]+-?/, '') || '~';
    let evs;
    try { evs = parseFile(file, project); } catch { continue; }
    for (const e of evs) {
      if (e.id !== ':' && seen.has(e.id)) continue;
      seen.add(e.id);
      all.push(e);
    }
  }
  return all.sort((a, b) => a.t - b.t);
}

function buildBlocks(events) {
  const blocks = [];
  let cur = null;
  for (const e of events) {
    if (!cur || e.t >= cur.end) {
      const start = Math.floor(e.t / HOUR) * HOUR;
      cur = { start, end: start + SESSION_MS, tokens: 0, cost: 0, events: [] };
      blocks.push(cur);
    }
    cur.tokens += weight(e);
    cur.cost += e.cost;
    cur.events.push(e);
  }
  return blocks;
}

function weekStart(now, anchor) {
  const d = new Date(now);
  d.setHours(anchor.hour, 0, 0, 0);
  const diff = (d.getDay() - anchor.dow + 7) % 7;
  d.setDate(d.getDate() - diff);
  if (d.getTime() > now) d.setDate(d.getDate() - 7);
  return d.getTime();
}

function compute(cfg, now = Date.now()) {
  const events = loadEvents();
  const blocks = buildBlocks(events);
  const active = blocks.length && now < blocks[blocks.length - 1].end ? blocks[blocks.length - 1] : null;

  const wStart = weekStart(now, cfg.weekAnchor);
  const wEnd = wStart + 7 * 24 * HOUR;
  const weekEvents = events.filter((e) => e.t >= wStart);
  const weekTokens = weekEvents.reduce((s, e) => s + weight(e), 0);
  const weekCost = weekEvents.reduce((s, e) => s + e.cost, 0);

  const weekTotals = new Map();
  for (const e of events) {
    const k = weekStart(e.t, cfg.weekAnchor);
    weekTotals.set(k, (weekTotals.get(k) || 0) + weight(e));
  }
  const pastWeekMax = Math.max(0, ...[...weekTotals.entries()].filter(([k]) => k !== wStart).map(([, v]) => v));
  const pastBlockMax = Math.max(0, ...blocks.filter((b) => b !== active).map((b) => b.tokens));

  const sessionLimit = cfg.sessionLimit || pastBlockMax || Math.max(1, active ? active.tokens : 1);
  const weeklyLimit = cfg.weeklyLimit || pastWeekMax || Math.max(1, weekTokens);

  const rates = blocks.filter((b) => b !== active && b.events.length >= 3).map((b) => b.tokens / Math.max(10, (b.events[b.events.length - 1].t - b.events[0].t) / 60e3)).sort((a, b) => a - b);
  const usual = rates.length >= 3 ? rates[Math.floor(rates.length / 2)] : 0;
  let ratio = 0;
  let burn = 0, projected = null;
  if (active) {
    const recent = active.events.filter((e) => e.t > now - 30 * 60e3);
    const span = Math.max(5 * 60e3, now - (recent[0] ? recent[0].t : now));
    burn = recent.reduce((s, e) => s + weight(e), 0) / (span / 60e3);
    if (usual && now - active.events[0].t >= 10 * 60e3) ratio = burn / usual;
    if (burn > 0) {
      const mins = (sessionLimit - active.tokens) / burn;
      projected = now + Math.max(0, mins) * 60e3;
    }
  }

  const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
    days.push({ t: d.getTime(), key: dayKey(d.getTime()), tokens: 0, cost: 0 });
  }
  const dayIdx = Object.fromEntries(days.map((d, i) => [d.key, i]));
  const hours = new Array(24).fill(0);
  const byModel = {}, byProject = {}, costByModel = {};
  let monthCost = 0;
  const todayKey = dayKey(now);
  let today = 0, todayCost = 0, weekCalls = 0, monthCalls = 0, todayCalls = 0, weekSave = 0, monthSave = 0;
  for (const e of events) {
    const k = dayKey(e.t);
    if (k in dayIdx) { days[dayIdx[k]].tokens += weight(e); days[dayIdx[k]].cost += e.cost; }
    if (e.t > now - 30 * 24 * HOUR) hours[new Date(e.t).getHours()] += weight(e);
    if (e.t >= wStart) {
      weekCalls++; weekSave += e.save;
      const mn = e.model.replace(/^claude-/, '').replace(/-\d{8}$/, '');
      byModel[mn] = (byModel[mn] || 0) + weight(e);
      costByModel[mn] = (costByModel[mn] || 0) + e.cost;
      byProject[e.project] = (byProject[e.project] || 0) + weight(e);
    }
    if (k === todayKey) { today += weight(e); todayCost += e.cost; todayCalls++; }
    if (e.t > now - 30 * 24 * HOUR) { monthCost += e.cost; monthCalls++; monthSave += e.save; }
  }
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, tokens]) => ({ name, tokens }));

  const dayAvg = days.slice(-8, -1).reduce((s, d) => s + d.tokens, 0) / 7;
  const cacheRead = weekEvents.reduce((s, e) => s + e.cr, 0);
  const cacheWrite = weekEvents.reduce((s, e) => s + e.cw, 0);

  return {
    now,
    session: active ? { cost: active.cost, tokens: active.tokens, limit: sessionLimit, start: active.start, end: active.end, burn, projected, ratio, usual } : { cost: 0, tokens: 0, limit: sessionLimit, start: null, end: null, burn: 0, projected: null, ratio: 0, usual },
    week: { cost: weekCost, tokens: weekTokens, limit: weeklyLimit, start: wStart, end: wEnd, pace: Math.min(1, (now - wStart) / (wEnd - wStart)) },
    today: { cost: todayCost, monthCost, tokens: today, avg: dayAvg },
    days, hours,
    models: top(byModel, 4).map((m) => ({ ...m, cost: costByModel[m.name] })),
    projects: top(byProject, 4),
    cache: { read: cacheRead, write: cacheWrite, savedWeek: weekSave, savedMonth: monthSave },
    limitsAuto: { session: !cfg.sessionLimit, weekly: !cfg.weeklyLimit },
    calls: { week: weekCalls, month: monthCalls, today: todayCalls },
    streak: streak(days),
  };
}

function streak(days) {
  let n = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].tokens > 0) n++; else if (i !== days.length - 1) break;
  }
  return n;
}

module.exports = { compute };
