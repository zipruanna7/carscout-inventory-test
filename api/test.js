// GET /api/test?dealer=ray-skillman-northeast&sample=10   |   &probe=1 checks access to several pages
// Read-only: fetches the dealer's public inventory and reports what was extracted. Writes nothing anywhere.
const dealers = require('../lib/dealers');
const { runDealerTest, probeDealer } = require('../lib/run-test');

module.exports = async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const id = url.searchParams.get('dealer');
  const sample = Math.min(Math.max(parseInt(url.searchParams.get('sample') || '10', 10) || 10, 1), 20);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (!id) { res.statusCode = 200; return res.end(JSON.stringify({ dealers: dealers.filter(d => d.active).map(d => ({ id: d.id, name: d.name })) })); }
  try {
    const report = url.searchParams.get('probe') ? await probeDealer(id) : await runDealerTest(id, { sample });
    res.statusCode = 200; res.end(JSON.stringify(report));
  } catch (e) {
    res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e.message || e) }));
  }
};
