# EEP Brief (2 Dec 2026)
Static PWA, no build. Files all at repo root (owner uploads from iPhone; no folders).
- index.html / app.css / app.js (UI, IndexedDB, pdf.js viewer) / ofp.js (OFP text -> route) / core.js (route -> EEP segments)
- pdf.min.mjs + pdf.worker.min.mjs = pdfjs-dist 4.10.38 legacy build.
- sw.js CACHE = eep-brief-v1 (bump on every change).
- The EEP pack (EEP-pack-<rev>.json) holds manual content: NEVER put it on GitHub. Owner loads it from Files; it lives in IndexedDB on the phone with the manual PDF.
- Pack is built in Hark's workspace: /workspace/work/eep-build/extract.py + pack.py from the manual PDF (pdftotext -layout).
- Turn direction is only shown where the manual prints LEFT/RIGHT; otherwise "Turn direct X" / "Continue to X" / "Turn back to X" from the route order.
