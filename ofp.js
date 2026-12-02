// OFP reader: turns the text of an Etihad OFP into route facts.
// Works on plain text (from pdf.js or pasted).
(function (root) {
  const AIRWAY = /^[A-Z]{1,2}\d{1,4}[A-Z]?$/;

  function dist(a, b) {
    const r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) / 2 * r), y = (b[0] - a[0]) * r;
    return Math.sqrt(x * x + y * y);
  }

  function parseOFP(text) {
    const t = text.replace(/\r/g, '');
    const out = { flight: null, date: null, reg: null, type: null, dep: null, arr: null,
                  waypoints: [], airways: [], firs: [], coords: {} };
    let m = t.match(/EY\s?0?(\d{3,4})\s*\/\s*(\d{2}[A-Za-z]{3}\d{2})\s*\/\s*([A-Z]{3})\s*-\s*([A-Z]{3})/);
    if (m) { out.flight = 'EY' + m[1]; out.date = m[2].toUpperCase(); out.depIata = m[3]; out.arrIata = m[4]; }
    m = t.match(/Reg:\s*([A-Z0-9-]+)/); if (m) out.reg = m[1];
    m = t.match(/\b(A3\d\d-\d{3}|A3\d\d|B?777-3\w*|B?787-\w+|A380-\w+)\b/); if (m) out.type = m[1];
    m = t.match(/\b([A-Z]{4})\/([A-Z]{3})\s+([A-Z]{4})\/([A-Z]{3})\b/); if (m) { out.dep = m[1]; out.arr = m[3]; }

    // Nav log rows: "|GOTKO 276 037 .85"
    const re = /\|\s*([A-Z0-9]{2,5})\s+\d{3}\s+\d{3}\s+\.\d{2}/g;
    let w; const seen = new Set();
    while ((w = re.exec(t))) {
      const id = w[1];
      if (/^(TOC|TOD|SEL|ETP\d?|EEP\d?|EXP\d?)$/.test(id)) continue;
      if (seen.has(id)) continue; // keep first pass of nav log only
      seen.add(id); out.waypoints.push(id);
    }
    // Coordinates from the wind table "N3555.2 GOTKO ... E07219.0"
    const cr = /([NS])(\d{2})(\d{2}\.\d)\s+([A-Z0-9]{2,5})\s[^\n]*\n\s*([EW])(\d{3})(\d{2}\.\d)/g;
    let c;
    while ((c = cr.exec(t))) {
      const lat = (+c[2] + +c[3] / 60) * (c[1] === 'S' ? -1 : 1);
      const lon = (+c[6] + +c[7] / 60) * (c[5] === 'W' ? -1 : 1);
      if (!out.coords[c[4]]) out.coords[c[4]] = [lat, lon];
    }
    // Airways from the ATC route string (-N0496F350 ... -RKSI) or the ROUTE block
    let rs = '';
    m = t.match(/-[NKM]\d{4}[FSAM]\d{3,4}([\s\S]*?)-[A-Z]{4}\d{4}/);
    if (m) rs = m[1];
    else { m = t.match(/ROUTE ID[^\n]*\n[^\n]*\n[-\s]*\n([\s\S]*?)\n-{10}/); if (m) rs = m[1]; }
    const toks = rs.split(/\s+/).map(s => s.split('/')[0]).filter(Boolean);
    out.airways = [...new Set(toks.filter(s => AIRWAY.test(s)))];
    const rwp = toks.filter(s => /^[A-Z]{2,5}$/.test(s) && s !== 'DCT' && !AIRWAY.test(s));
    if (!out.waypoints.length) out.waypoints = rwp;
    else {
      // add route-string points the nav log skipped, after their predecessor
      for (let i = 0; i < rwp.length; i++) {
        if (out.waypoints.includes(rwp[i])) continue;
        let j = i - 1; while (j >= 0 && !out.waypoints.includes(rwp[j])) j--;
        let k = i + 1; while (k < rwp.length && !out.waypoints.includes(rwp[k])) k++;
        const lo = j >= 0 ? out.waypoints.indexOf(rwp[j]) : 0;
        const hi = k < rwp.length ? out.waypoints.indexOf(rwp[k]) : out.waypoints.length - 1;
        let at = lo + 1;
        const P = out.coords[rwp[i]];
        if (P && hi > lo) {
          let best = Infinity;
          for (let q = lo; q < hi; q++) {
            const A = out.coords[out.waypoints[q]], B = out.coords[out.waypoints[q + 1]];
            if (!A || !B) continue;
            const c = dist(A, P) + dist(P, B) - dist(A, B);
            if (c < best) { best = c; at = q + 1; }
          }
        }
        out.waypoints.splice(at, 0, rwp[i]);
      }
    }
    m = t.match(/EET\/((?:[A-Z]{4}\d{4}\s*)+)/);
    if (m) out.firs = m[1].trim().split(/\s+/).map(s => s.slice(0, 4));
    return out;
  }

  // Free text the user pastes: a route string or a list of waypoints.
  function parseRouteText(text) {
    const toks = text.toUpperCase().split(/[\s,]+/).map(s => s.split('/')[0]).filter(Boolean);
    return {
      waypoints: toks.filter(s => /^[A-Z]{2,5}$/.test(s) && s !== 'DCT'),
      airways: toks.filter(s => AIRWAY.test(s)),
      firs: [], coords: {}
    };
  }

  const api = { parseOFP, parseRouteText };
  if (typeof module !== 'undefined') module.exports = api; else root.OFP = api;
})(this);
