const dealers = require('./dealers');
const adapters = { dealerinspire: require('./adapters/dealerinspire') };

const UA = 'TheCarScoutInventoryTest/0.1 (+https://www.the-carscout.com)';

async function getText(fetchImpl, url, timeoutMs = 12000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  const started = Date.now();
  try {
    const r = await fetchImpl(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xml;q=0.9,*/*;q=0.8' }, signal: ctl.signal, redirect: 'follow' });
    const body = await r.text();
    return { ok: r.ok, status: r.status, body, ms: Date.now() - started, finalUrl: r.url || url };
  } catch (e) {
    return { ok: false, status: 0, body: '', ms: Date.now() - started, error: e.name === 'AbortError' ? 'timed out' : String(e.message || e) };
  } finally { clearTimeout(t); }
}

function pickSample(list, n) {
  const newer = list.filter(v => v.condition === 'new'), used = list.filter(v => v.condition === 'used');
  const half = Math.ceil(n / 2), out = [];
  out.push(...used.slice(0, Math.max(half, n - newer.length)));
  out.push(...newer.slice(0, n - out.length));
  return out.slice(0, n);
}

async function pool(items, size, fn) {
  const res = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const k = i++; res[k] = await fn(items[k]); }
  }));
  return res;
}

async function runDealerTest(dealerId, { sample = 10, fetchImpl = fetch } = {}) {
  const dealer = dealers.find(d => d.id === dealerId);
  if (!dealer) return { ok: false, error: 'unknown dealer: ' + dealerId };
  const adapter = adapters[dealer.platform];
  if (!adapter) return { ok: false, error: 'no adapter for platform ' + dealer.platform };

  const report = { dealer: { id: dealer.id, name: dealer.name }, ranAt: new Date().toISOString(), checks: {} };
  const sm = await getText(fetchImpl, dealer.baseUrl + dealer.sitemapPath);
  report.sitemap = { status: sm.status, ms: sm.ms, error: sm.error || null };
  if (!sm.ok) { report.ok = false; report.checks.serverAccess = { pass: false, detail: `sitemap returned ${sm.status || sm.error}` }; return report; }

  const list = adapter.parseSitemap(sm.body);
  const vins = new Set(list.map(v => v.vin).filter(Boolean));
  report.sitemap.total = list.length;
  report.sitemap.new = list.filter(v => v.condition === 'new').length;
  report.sitemap.used = list.filter(v => v.condition === 'used').length;
  report.sitemap.uniqueVins = vins.size;

  const picks = pickSample(list, sample);
  const vehicles = await pool(picks, 3, async (p) => {
    const r = await getText(fetchImpl, p.url);
    if (!r.ok) return { vin: p.vin, listing_url: p.url, condition: p.condition, http: r.status, error: r.error || `HTTP ${r.status}`, available: false, photos: [] };
    const v = adapter.parseVehicle(r.body, p.url);
    v.http = r.status; v.ms = r.ms;
    v.vinMatchesSitemap = !!(v.vin && p.vin && v.vin === p.vin);
    return v;
  });
  report.vehicles = vehicles;

  const fetched = vehicles.filter(v => v.http === 200);
  const used = fetched.filter(v => v.condition === 'used');
  const rate = (arr, f) => arr.length ? arr.filter(f).length + '/' + arr.length : '0/0';
  const all = (arr, f) => arr.length > 0 && arr.every(f);
  report.checks = {
    serverAccess: { pass: fetched.length > 0, detail: `sitemap ${sm.status}; vehicle pages ${rate(vehicles, v => v.http === 200)}` },
    inventoryList: { pass: list.length > 0 && vins.size === list.length, detail: `${list.length} vehicles, ${vins.size} unique VINs` },
    vinAndDetails: { pass: all(fetched, v => v.vin && v.year && v.make && v.model && v.vinMatchesSitemap), detail: rate(fetched, v => v.vin && v.year && v.make && v.model) },
    pricing: { pass: all(fetched, v => v.price), detail: rate(fetched, v => v.price) },
    mileageUsed: { pass: all(used, v => v.mileage !== null), detail: used.length ? rate(used, v => v.mileage !== null) + ' used cars' : 'no used cars sampled' },
    photos: { pass: all(fetched, v => v.photos.length > 0), detail: rate(fetched, v => v.photos.length > 0) + ` (avg ${fetched.length ? Math.round(fetched.reduce((a, v) => a + v.photos.length, 0) / fetched.length) : 0} per car)` },
    availability: { pass: all(fetched, v => typeof v.available === 'boolean'), detail: rate(fetched, v => v.available) + ' marked available' }
  };
  report.ok = Object.values(report.checks).every(c => c.pass);
  return report;
}

const PROBE_PATHS = [
  { label: 'llms.txt', path: '/llms.txt' },
  { label: 'LLM inventory', path: '/llm/inventory/' },
  { label: 'Vehicle listing', path: '/inventory/new-2026-gmc-acadia-elevation-front-wheel-drive-suv-1gkenkksxtj144028/' },
  { label: 'Inventory sitemap', path: null },
  { label: 'Homepage', path: '/' }
];

async function probeDealer(dealerId, { fetchImpl = fetch } = {}) {
  const dealer = dealers.find(d => d.id === dealerId);
  if (!dealer) return { ok: false, error: 'unknown dealer: ' + dealerId };
  const results = [];
  for (const p of PROBE_PATHS) {
    const url = dealer.baseUrl + (p.path === null ? dealer.sitemapPath : p.path);
    const r = await getText(fetchImpl, url);
    const b = r.body || '';
    const challenge = /cf-chl|challenge-platform|Just a moment|Access Denied|captcha|akamai|incapsula|perimeterx/i.test(b);
    results.push({ label: p.label, url, status: r.status, ms: r.ms, bytes: b.length, error: r.error || null,
      blockedPage: !r.ok && challenge, snippet: b.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) });
  }
  const okCount = results.filter(r => r.status === 200).length;
  const verdict = okCount === 0 ? 'Entire site blocked for servers' : okCount === results.length ? 'No restriction found' : 'Partially blocked — only some pages';
  return { dealer: { id: dealer.id, name: dealer.name }, ranAt: new Date().toISOString(), verdict, results };
}

module.exports = { runDealerTest, pickSample, getText, probeDealer, PROBE_PATHS };
