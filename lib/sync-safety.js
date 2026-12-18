// Removal safeguards for the future sync. Pure logic, no database.
// A failed or suspicious pull never removes a dealer's inventory.
const MIN_RATIO = 0.6;      // new pull must have at least 60% of last known count
const MISSES_TO_REMOVE = 2; // a car must be missing from 2 successful pulls in a row

function planSync({ previous = [], pulled = [], pullOk = true }) {
  // previous: [{vin, misses}] currently stored for this dealer; pulled: [{vin,...}] from this run
  if (!pullOk) return { action: 'skip', reason: 'pull failed — nothing changed', upserts: [], markMissing: [], remove: [] };
  if (previous.length >= 5 && pulled.length < previous.length * MIN_RATIO) {
    return { action: 'skip', reason: `pull returned ${pulled.length} vs ${previous.length} last time — held for review`, upserts: [], markMissing: [], remove: [] };
  }
  const seen = new Set(pulled.map(v => v.vin));
  const byVin = new Map();
  for (const v of pulled) if (v.vin && !byVin.has(v.vin)) byVin.set(v.vin, v); // de-dupe by VIN
  const markMissing = [], remove = [];
  for (const p of previous) {
    if (seen.has(p.vin)) continue;
    const misses = (p.misses || 0) + 1;
    if (misses >= MISSES_TO_REMOVE) remove.push(p.vin); else markMissing.push({ vin: p.vin, misses });
  }
  return { action: 'apply', reason: 'ok', upserts: [...byVin.values()], markMissing, remove };
}

module.exports = { planSync, MIN_RATIO, MISSES_TO_REMOVE };
