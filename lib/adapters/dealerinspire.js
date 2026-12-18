// Dealer Inspire adapter: reads the inventory sitemap and individual vehicle pages.
const VIN_RE = /\b([A-HJ-NPR-Z0-9]{17})\b/i;

function parseSitemap(xml) {
  const out = [];
  const blocks = xml.match(/<url>[\s\S]*?<\/url>/g) || [];
  for (const b of blocks) {
    const loc = (b.match(/<loc>\s*([^<\s]+)\s*<\/loc>/) || [])[1];
    if (!loc || !/\/inventory\//.test(loc)) continue;
    const lastmod = (b.match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/) || [])[1] || null;
    const slug = loc.replace(/\/+$/, '').split('/').pop();
    const vinM = slug.match(/-([a-hj-npr-z0-9]{17})$/i);
    const cond = /\/inventory\/new-/i.test(loc) ? 'new' : /\/inventory\/(used|certified|cpo)-/i.test(loc) ? 'used' : null;
    out.push({ url: loc, lastmod, vin: vinM ? vinM[1].toUpperCase() : null, condition: cond });
  }
  return out;
}

function extractJsonObject(src, startIdx) {
  // Returns the balanced {...} starting at startIdx, respecting strings.
  let depth = 0, inStr = false, esc = false;
  for (let i = startIdx; i < src.length; i++) {
    const c = src[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(startIdx, i + 1); }
  }
  return null;
}

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function findMileage(veh, html) {
  for (const k of ['miles', 'mileage', 'odometer', 'odometer_reading', 'vehicle_miles']) {
    if (veh && num(veh[k]) !== null) return { value: num(veh[k]), source: 'vehicle.' + k };
  }
  const ld = html.match(/"mileageFromOdometer"\s*:\s*\{[^}]*?"value"\s*:\s*"?([\d,]+)/);
  if (ld) return { value: num(ld[1]), source: 'json-ld' };
  const di = html.match(/data-(?:vehicle-)?(?:miles|mileage|odometer)\s*=\s*"([\d,]+)"/i);
  if (di) return { value: num(di[1]), source: 'data-attribute' };
  const txt = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const lab = txt.match(/\b(?:Mileage|Odometer|Miles)\s*:?\s*([\d]{1,3}(?:,\d{3})+|\d{1,7})\b/i);
  if (lab) return { value: num(lab[1]), source: 'page-label' };
  return { value: null, source: null };
}

function parseVehicle(html, url) {
  const issues = [];
  let veh = null;
  const marker = html.indexOf('inventory_localization');
  if (marker >= 0) {
    const vIdx = html.indexOf('"vehicle"', marker);
    const brace = vIdx >= 0 ? html.indexOf('{', vIdx) : -1;
    const obj = brace >= 0 ? extractJsonObject(html, brace) : null;
    try { veh = obj ? JSON.parse(obj) : null; } catch (e) { issues.push('vehicle data unreadable'); }
  } else issues.push('vehicle data block not found');

  const vin = (veh && veh.vin) || ((url.match(/-([a-hj-npr-z0-9]{17})\/?$/i) || [])[1]) || null;
  const photos = [];
  if (vin) {
    const re = new RegExp('https://[^"\'\\s)]+/' + vin + '/[^"\'\\s)]+?\\.(?:jpe?g|png|webp)', 'gi');
    for (const m of html.match(re) || []) if (!/\/thumbnails?\//i.test(m) && !photos.includes(m)) photos.push(m);
  }
  const mil = findMileage(veh, html);
  const type = veh && veh.type ? String(veh.type) : '';
  const condition = /new/i.test(type) ? 'new' : type ? 'used' : null;
  const soldText = /\b(this vehicle (has been|is) sold|vehicle is no longer available|no longer in stock)\b/i.test(html);

  return {
    vin: vin ? String(vin).toUpperCase() : null,
    stock_number: veh && veh.stock || null,
    condition,
    condition_label: type || null,
    year: veh ? num(veh.year) : null,
    make: veh && veh.make || null,
    model: veh && veh.model || null,
    trim: veh && veh.trim || null,
    body_style: veh && veh.body || null,
    exterior_color: veh && veh.ext_color || null,
    engine: veh && veh.engine_description || null,
    fuel_type: veh && veh.fueltype || null,
    price: veh ? num(veh.our_price) : null,
    msrp: veh ? num(veh.original_price) : null,
    mileage: mil.value,
    mileage_source: mil.source,
    date_in_stock: veh && veh.date_in_stock || null,
    location: veh && veh.item_location || null,
    photos,
    listing_url: url,
    available: !!veh && !soldText,
    issues
  };
}

module.exports = { parseSitemap, parseVehicle, findMileage, VIN_RE };
