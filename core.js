// Matches an OFP route against the EEP pack.
(function (root) {
  const FIR = {
    OI: ['IRAN'], OR: ['IRAQ'], OO: ['OMAN'], OS: ['SYRIA'], OL: ['SYRIA'], OP: ['PAKISTAN'],
    VN: ['NEPAL'], UA: ['KAZAKHSTAN'], UT: ['UZBEKISTAN', 'TAJIKISTAN'], UC: ['KYRGYZSTAN'],
    LT: ['TURKIYE'], UG: ['ARMENIA', 'GEORGIA'], UB: ['AZERBAIJAN'], UR: ['RUSSIA'], UU: ['RUSSIA'],
    LB: ['BALKANS'], LY: ['BALKANS'], LG: ['GREECE'], LW: ['BALKANS'], LQ: ['BALKANS'], LD: ['BALKANS'], LA: ['BALKANS'], LR: ['BALKANS'],
    LS: ['ALPS'], LI: ['ALPS'], LO: ['ALPS'], ED: ['ALPS'], LF: ['ALPS', 'FRANCE'], LE: ['SPAIN'],
    BG: ['GREENLAND'], BI: ['GREENLAND'], UK: ['UKRAINE'],
    HK: ['KENYA'], GM: ['MOROCCO'], HU: ['UGANDA'], HR: ['RWANDA'], HB: ['BURUNDI'], FZ: ['CONGO'], HT: ['TANZANIA'],
    HA: ['ETHIOPIA'], HH: ['ERITREA'], VY: ['MYANMAR'], VL: ['LAOS'], VV: ['VIETNAM'],
    ZG: ['CHINA SOUTH EAST'], ZP: ['CHINA SOUTH EAST'], ZJ: ['CHINA SOUTH EAST'], ZU: ['CHINA SOUTH EAST'],
    WM: ['MALAYSIA'], WS: ['SINGAPORE'], WI: ['INDONESIA'], WA: ['INDONESIA'], RJ: ['JAPAN'],
    CZ: ['NORTH AMERICA'], KZ: ['NORTH AMERICA'], PA: ['NORTH AMERICA']
  };

  function covered(type) {
    if (!type) return null;
    return /A32[01]|A35|77[7W]|777|B77/.test(type);
  }

  function classify(o, route, segIdx) {
    const first = o.first_action || '';
    const all = o.steps.join(' ');
    let m = all.match(/\b(LEFT|RIGHT)\b(?:\s+turn)?/i);
    if (m && /turn/i.test(all.slice(Math.max(0, m.index - 12), m.index + 15))) return { kind: 'turn', dir: m[1].toUpperCase(), text: m[1].toUpperCase() + ' turn' };
    m = first.match(/Return to\s+([A-Z]{2,5})/);
    if (m) return { kind: 'back', to: m[1], text: 'Turn back to ' + m[1] };
    m = first.match(/Turn direct to\s+([A-Z]{2,5})/);
    if (m) {
      const i = route ? route.waypoints.indexOf(m[1]) : -1;
      if (i >= 0 && segIdx != null && i < segIdx) return { kind: 'back', to: m[1], text: 'Turn back direct ' + m[1] };
      return { kind: 'direct', to: m[1], text: 'Turn direct ' + m[1] };
    }
    m = null;
    const ai = first.indexOf('→');
    if (ai >= 0) {
      const tk = first.slice(ai + 1).replace(/[,.]/g, ' ').split(/\s+/).filter(Boolean);
      const t = tk.find(x => /^[A-Z]{2,5}$/.test(x) && !/^[A-Z]{1,2}\d/.test(x) && !['DCT', 'VIA'].includes(x.toUpperCase()));
      if (t) m = [null, t];
    }
    if (m) {
      const i = route ? route.waypoints.indexOf(m[1]) : -1;
      if (i >= 0 && segIdx != null && i < segIdx) return { kind: 'back', to: m[1], text: 'Turn back to ' + m[1] };
      if (i >= 0) return { kind: 'ahead', to: m[1], text: 'Continue to ' + m[1] };
      return { kind: 'direct', to: m[1], text: 'Proceed ' + m[1] };
    }
    return { kind: 'see', text: first.replace(/^Apply OBSTACLE STRATEGY,?\s*/i, '') || 'See steps' };
  }

  function buildBrief(pack, route) {
    const wp = route.waypoints || [];
    const idx = new Map(wp.map((w, i) => [w, i]));
    const rAw = new Set(route.airways || []);
    const dir = route.dep === 'OMAA' ? 'OUT' : (route.arr === 'OMAA' ? 'IN' : null);
    const segs = [];
    const areasUsed = new Set();
    for (const s of pack.sections) {
      if (s.kind !== 'route' || !s.options.length) continue;
      if (dir && s.dir && s.dir !== dir) continue;
      const pts = [...new Set(s.points)];
      const pres = pts.filter(p => idx.has(p));
      let ok = false, order = null;
      if (pres.length >= 2) {
        const ii = pres.map(p => idx.get(p));
        ok = ii.every((v, i) => i === 0 || v > ii[i - 1]);
        order = ii[0];
      } else if (pres.length === 1) {
        if (pts.length === 1) ok = true;
        else if (s.airways.length && s.airways.every(a => rAw.has(a))) ok = true;
        order = idx.get(pres[0]) - (pts.indexOf(pres[0]) > 0 ? 0.5 : 0);
      }
      if (ok && s.only && route.type && !route.type.includes(s.only.replace(/^B/, ''))) ok = false;
      if (ok) {
        segs.push({ sec: s, order, at: Math.floor(order), strong: pres.length >= 2 });
        if (s.area) areasUsed.add(s.area);
      }
    }
    // a single-point match only counts next to a strong match in the same area
    for (let i = segs.length - 1; i >= 0; i--) {
      const x = segs[i]; if (x.strong) continue;
      const pts = new Set(x.sec.points);
      const keep = (pts.size > 1 && x.sec.airways.length) || segs.some(y => y.strong && y.sec.region === x.sec.region && y.sec.area === x.sec.area && y.sec.group === x.sec.group);
      if (!keep) segs.splice(i, 1);
    }
    segs.sort((a, b) => a.order - b.order || (a.sec.area || '').localeCompare(b.sec.area || '') || a.sec.id - b.sec.id);

    // overviews (min fuel / weight limits) for the route areas used
    const overviews = pack.sections.filter(s => s.kind === 'overview' && (
      (s.area && areasUsed.has(s.area)) ||
      (segs.some(x => x.sec.region === s.region && x.sec.group.startsWith('PAKISTAN')) && /PS - DSC/.test(s.name))));

    // area-based procedures from the FIRs crossed
    const keys = new Set();
    for (const f of route.firs || []) (FIR[f.slice(0, 2)] || []).forEach(k => keys.add(k));
    const routeWords = new Set(wp);
    const areas = [];
    for (const s of pack.sections) {
      if (s.kind !== 'area') continue;
      const g = (s.group + ' ' + s.region).toUpperCase();
      const k = [...keys].find(k => g.includes(k));
      if (!k) continue;
      const hits = (s.words || []).filter(w => routeWords.has(w));
      const isMap = /^AREAS?\b|AREA - AREAS|ALL/.test(s.name) || s.group === 'ALL';
      areas.push({ sec: s, country: k, hits, isMap });
    }
    areas.sort((a, b) => (b.hits.length > 0) - (a.hits.length > 0) || a.sec.pages[0] - b.sec.pages[0]);
    return { dir, segments: segs, overviews, areas, covered: covered(route.type) };
  }

  const api = { buildBrief, classify, covered };
  if (typeof module !== 'undefined') module.exports = api; else root.EEPCore = api;
})(this);
