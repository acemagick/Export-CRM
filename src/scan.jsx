// Reads bills in the browser: text PDFs directly, photos and scans with free OCR.
// The tools are loaded from our own site (dist/scan) the first time a bill is read.

const scanUrl = f => new URL('scan/' + f, window.location.href.split(/[?#]/)[0]).href;
const MAX_BILL_PAGES = 5;
let pdfTool, ocrTool;
const loadPdf = () => pdfTool || (pdfTool = import(scanUrl('pdf.min.mjs')).then(m => { m.GlobalWorkerOptions.workerSrc = scanUrl('pdf.worker.min.mjs'); return m; }).catch(e => { pdfTool = null; throw e; }));
const loadOcr = say => ocrTool || (ocrTool = (async () => {
  if (!window.Tesseract) await new Promise((ok, bad) => { const s = document.createElement('script'); s.src = scanUrl('tesseract.min.js'); s.onload = ok; s.onerror = () => bad(new Error('load')); document.head.appendChild(s); });
  return window.Tesseract.createWorker('eng', 1, { workerPath: scanUrl('worker.min.js'), corePath: scanUrl('core'), langPath: scanUrl('lang'), workerBlobURL: false, logger: m => m.status === 'recognizing text' && say(Math.round(m.progress * 100)) });
})().catch(e => { ocrTool = null; throw e; }));

// Cleans a photo for reading: even light, straight, dark header bands turned light, table lines erased.
function forOcr(img, w, h, turn = 0, size = 1) {
  const side = turn % 180 !== 0, iw = side ? h : w, ih = side ? w : h, k = Math.min(3, Math.max(0.2, 2300 / iw), 5000 / ih) * size;
  const W = Math.round(iw * k), H = Math.round(ih * k), c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
  const draw = tilt => { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.translate(W / 2, H / 2); g.rotate(turn * Math.PI / 180 + tilt); g.drawImage(img, -w * k / 2, -h * k / 2, w * k, h * k); };
  const grey = () => {
    const a = g.getImageData(0, 0, W, H).data, v = new Uint8Array(W * H); for (let i = 0; i < v.length; i++) v[i] = (a[i * 4] * 77 + a[i * 4 + 1] * 150 + a[i * 4 + 2] * 29) >> 8;
    const s = new Uint8Array(v); // light smoothing against camera grain
    for (let y = 1; y < H - 1; y++) for (let x = 1, i = y * W + 1; x < W - 1; x++, i++) s[i] = (v[i] * 4 + (v[i - 1] + v[i + 1] + v[i - W] + v[i + W]) * 2 + v[i - W - 1] + v[i - W + 1] + v[i + W - 1] + v[i + W + 1]) >> 4;
    const T = 64, tw = Math.ceil(W / T), th = Math.ceil(H / T), lv = new Float32Array(tw * th), up = new Float32Array(tw * th);
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) { const hist = new Uint16Array(256); let n = 0; for (let y = ty * T; y < Math.min(H, ty * T + T); y += 2) for (let x = tx * T; x < Math.min(W, tx * T + T); x += 2) { hist[s[y * W + x]]++; n++; } let q = 255, m = 0; while (q > 0 && (m += hist[q]) < n * 0.25) q--; lv[ty * tw + tx] = q; }
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) { let m = 0; for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (ty + y >= 0 && ty + y < th && tx + x >= 0 && tx + x < tw) m = Math.max(m, lv[(ty + y) * tw + tx + x]); up[ty * tw + tx] = Math.max(40, m); }
    for (let y = 0; y < H; y++) { const fy = Math.max(0, Math.min(th - 1, y / T - 0.5)), y0 = fy | 0, y1 = Math.min(th - 1, y0 + 1), b = fy - y0; for (let x = 0; x < W; x++) { const fx = Math.max(0, Math.min(tw - 1, x / T - 0.5)), x0 = fx | 0, x1 = Math.min(tw - 1, x0 + 1), e = fx - x0; const paper = (up[y0 * tw + x0] * (1 - e) + up[y0 * tw + x1] * e) * (1 - b) + (up[y1 * tw + x0] * (1 - e) + up[y1 * tw + x1] * e) * b; const i = y * W + x; s[i] = Math.max(0, Math.min(255, (s[i] / paper - 0.3) * 425)); } }
    return noPicture(s, W, H);
  };
  draw(0); let s = grey();
  // How much is it turned? Straight text gives the sharpest rows.
  const N = 48, nw = Math.ceil(W / N), nh = Math.ceil(H / N), full = new Uint8Array(nw * nh); // leaves out the desk around the paper
  for (let ty = 0; ty < nh; ty++) for (let tx = 0; tx < nw; tx++) { let n = 0, all = 0; for (let y = ty * N; y < Math.min(H, ty * N + N); y += 3) for (let x = tx * N; x < Math.min(W, tx * N + N); x += 3) { all++; if (s[y * W + x] < 225) n++; } full[ty * nw + tx] = n > all * 0.6 ? 1 : 0; }
  const nearFull = (x, y) => { const tx = x / N | 0, ty = y / N | 0; for (let b = -1; b <= 1; b++) for (let e = -1; e <= 1; e++) { const q = ty + b, r = tx + e; if (q < 0 || r < 0 || q >= nh || r >= nw || full[q * nw + r]) return true; } return false; };
  const dots = []; for (let y = 4; y < H; y++) for (let x = 4 + y * 5 % 7; x < W; x += 7) if (s[y * W + x] < 110 && !nearFull(x, y)) dots.push(x, y);
  const sharp = deg => { const m = Math.tan(deg * Math.PI / 180), rows = new Float32Array((H + W) / 2 + 2); for (let i = 0; i < dots.length; i += 2) rows[Math.max(0, Math.round((dots[i + 1] - dots[i] * m + W / 4) / 3))]++; let q = 0; for (let i = 1; i < rows.length; i++) { const d = rows[i] - rows[i - 1]; q += d * d; } return q; };
  let best = 0, top = sharp(0) * 1.02; for (const step of [1, 0.2]) { const mid = best; for (let d = mid - (step === 1 ? 10 : 1); d <= mid + (step === 1 ? 10 : 1); d += step) { const q = sharp(d); if (q > top) { top = q; best = d; } } }
  if (Math.abs(best) > 0.1) { draw(-best * Math.PI / 180); s = grey(); }
  s = flatten(s, W, H, nearFull);
  // White text on a dark band becomes dark text on white.
  const spans = []; for (let y = 0; y < H; y++) { let from = -1, last = -1, n = 0, hit = null; for (let x = 0; x <= W; x++) { const dark = x < W && s[y * W + x] < 130; if (dark) { if (from < 0) from = x; last = x; n++; } if (from >= 0 && (x === W || x - last > 45)) { if (last - from > W * 0.2 && n > (last - from) * 0.55 && (!hit || last - from > hit[1] - hit[0])) hit = [from, last]; from = -1; n = 0; } } spans.push(hit); }
  for (let y = 0; y < H; y++) if (spans[y]) { let e = y; while (e + 1 < H && spans[e + 1] && Math.abs(spans[e + 1][0] - spans[y][0]) < 60) e++; if (e - y > 24) for (let r = y; r <= e; r++) for (let x = spans[r][0]; x <= spans[r][1]; x++) s[r * W + x] = 255 - s[r * W + x]; y = e; }
  // Long thin runs are table lines, not letters.
  const dark = new Uint8Array(W * H); for (let i = 0; i < dark.length; i++) dark[i] = s[i] < 170 ? 1 : 0;
  const wipe = (n, len, step, lines, across) => { for (let l = 0; l < lines; l++) for (let i = 0; i < n;) { let e = i; while (e < n && dark[l * across + e * step]) e++; if (e - i > len) for (let j = Math.max(0, i - 2); j < Math.min(n, e + 2); j++) for (let o = -2; o <= 2; o++) { const q = l * across + j * step + o * across; if (q >= 0 && q < s.length) s[q] = 255; } i = e + 1; } };
  wipe(W, 85, 1, H, W); wipe(H, 75, W, W, 1);
  const out = g.createImageData(W, H); for (let i = 0; i < s.length; i++) { out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = s[i]; out.data[i * 4 + 3] = 255; }
  g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(out, 0, 0); return c;
}
// A picture or tint printed behind the text is turned white. Anything wider than a letter stroke counts as picture.
function noPicture(s, W, H) {
  const K = 3, R = 4, w = Math.ceil(W / K), h = Math.ceil(H / K); let a = new Uint8Array(w * h);
  for (let y = 0; y < H; y++) { const r = (y / K | 0) * w; for (let x = 0, i = y * W; x < W; x++, i++) { const q = r + (x / K | 0); if (s[i] > a[q]) a[q] = s[i]; } }
  const run = (src, n, step, lines, across, pick) => { const out = new Uint8Array(src.length); for (let l = 0; l < lines; l++) for (let i = 0; i < n; i++) { let m = src[l * across + i * step]; for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) m = pick(m, src[l * across + j * step]); out[l * across + i * step] = m; } return out; };
  const max = (p, q) => p > q ? p : q, min = (p, q) => p < q ? p : q;
  a = run(run(a, w, 1, h, w, max), h, w, w, 1, max); a = run(run(a, w, 1, h, w, min), h, w, w, 1, min);
  for (let y = 0; y < H; y++) for (let x = 0, i = y * W; x < W; x++, i++) {
    const fy = Math.max(0, y / K - 0.33), fx = Math.max(0, x / K - 0.33), y0 = fy | 0, x0 = fx | 0, y1 = Math.min(h - 1, y0 + 1), x1 = Math.min(w - 1, x0 + 1), b = fy - y0, e = fx - x0;
    const back = (a[y0 * w + x0] * (1 - e) + a[y0 * w + x1] * e) * (1 - b) + (a[y1 * w + x0] * (1 - e) + a[y1 * w + x1] * e) * b;
    if (back > 240 || back < 60) continue; // clean paper, or solid dark: a band or very big letters
    const v = Math.max(0, 255 - (back - s[i]) * 255 / Math.max(back * 0.8, 90)), mix = Math.min(1, (back - 60) / 50); s[i] = s[i] * (1 - mix) + v * mix;
  }
  return s;
}
// Paper that is bent or photographed at an angle: finds the slope of the text in each part of the page and makes the rows level.
function flatten(s, W, H, desk) {
  const nx = 9, ny = Math.max(6, Math.round(H / W * 9)), TW = W / 4.5, TH = W / 11, A = 29, deg = i => (i - 14) * 0.6; const vol = new Float32Array(nx * ny * A);
  for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) {
    const cx = (tx + 0.5) * W / nx, cy = (ty + 0.5) * H / ny, dots = []; for (let y = Math.max(1, cy - TH | 0); y < Math.min(H, cy + TH); y++) for (let x = Math.max(0, cx - TW / 2 | 0) + y * 3 % 5; x < Math.min(W, cx + TW / 2); x += 5) if (s[y * W + x] < 120 && !desk(x, y)) dots.push(x - cx, y - cy);
    if (dots.length < 200) continue; const q = [];
    for (let i = 0; i < A; i++) { const m = Math.tan(deg(i) * Math.PI / 180), n = Math.ceil(TH + TW * 0.15), rows = new Float32Array(n + 4); for (let d = 0; d < dots.length; d += 2) rows[Math.round((dots[d + 1] - dots[d] * m + n) / 2) + 1]++; let e = 0; for (let r = 1; r < rows.length; r++) e += (rows[r] - rows[r - 1]) ** 2; q.push(e); }
    const low = q.slice().sort((a, b) => a - b)[A >> 1], top = Math.max(...q), trust = Math.min(1, (top / low - 1) / 0.8) * Math.min(1, dots.length / 1500); for (let i = 0; i < A; i++) vol[(ty * nx + tx) * A + i] = trust * Math.max(0, q[i] - low) / (top - low || 1);
  }
  const slope = new Float32Array(nx * ny); let bend = 0;
  for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) { // neighbours vote too, so that one odd spot does not matter
    const sum = new Float32Array(A); for (let b = -2; b <= 2; b++) for (let e = -1; e <= 1; e++) { const y = ty + b, x = tx + e; if (y < 0 || x < 0 || y >= ny || x >= nx) continue; const g = (b ? Math.abs(b) > 1 ? 0.25 : 0.6 : 1) * (e ? 0.5 : 1); for (let i = 0; i < A; i++) sum[i] += g * vol[(y * nx + x) * A + i]; }
    let at = 14, top = 0.15; for (let i = 0; i < A; i++) { const v = sum[i] + ((sum[i - 1] || 0) + (sum[i + 1] || 0)) * 0.5; if (v > top) { top = v; at = i; } }
    let m = 0, n = 0; for (let i = Math.max(0, at - 1); i <= Math.min(A - 1, at + 1); i++) { m += deg(i) * sum[i]; n += sum[i]; } slope[ty * nx + tx] = n ? m / n : 0; bend = Math.max(bend, Math.abs(slope[ty * nx + tx]));
  }
  if (bend < 0.7) return s;
  const soft = slope.map((v, i) => { let m = 0, n = 0; const ty = i / nx | 0, tx = i % nx; for (let b = -1; b <= 1; b++) for (let e = -1; e <= 1; e++) { const y = ty + b, x = tx + e; if (y < 0 || x < 0 || y >= ny || x >= nx) continue; const g = (b ? 1 : 2) * (e ? 1 : 2); m += g * slope[y * nx + x]; n += g; } return Math.tan(m / n * Math.PI / 180); });
  const at = (x, y) => { const fx = Math.max(0, Math.min(nx - 1, x * nx / W - 0.5)), fy = Math.max(0, Math.min(ny - 1, y * ny / H - 0.5)), x0 = fx | 0, y0 = fy | 0, x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1), e = fx - x0, b = fy - y0; return (soft[y0 * nx + x0] * (1 - e) + soft[y0 * nx + x1] * e) * (1 - b) + (soft[y1 * nx + x0] * (1 - e) + soft[y1 * nx + x1] * e) * b; };
  const out = new Uint8Array(W * H).fill(255), ys = new Float32Array(H), step = new Float32Array(H); const mid = W >> 1;
  for (const dir of [1, -1]) { for (let y = 0; y < H; y++) ys[y] = y; for (let x = mid + (dir < 0 ? -1 : 0); x >= 0 && x < W; x += dir) for (let y = 0; y < H; y++) { // follow each row of text from the middle to the edge
    const q = ys[y], y0 = Math.floor(q); if (y0 >= 0 && y0 < H - 1) { const f = q - y0, i = y0 * W + x; out[y * W + x] = s[i] * (1 - f) + s[i + W] * f; } if ((x & 7) === 0 || x === mid || x === mid - 1) step[y] = at(x, q) * dir; ys[y] += step[y];
  } }
  return out;
}
async function ocrCanvas(canvas, say) {
  ocrCanvas.say = say; const worker = await loadOcr(p => ocrCanvas.say(p));
  const pass = async mode => {
    await worker.setParameters({ tessedit_pageseg_mode: mode, user_defined_dpi: '270' }); const { data } = await worker.recognize(canvas, {}, { blocks: true });
    return { sure: data.confidence, words: (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words))).filter(w => w.confidence > 25 || w.text.replace(/[^\p{L}\p{N}]/gu, '').length > 4).map(w => ({ text: w.text, sure: w.confidence, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1 })) };
  };
  const one = await pass('11'); if (one.sure < 45) return one; // first scattered text, as in tables
  const hits = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  const two = await pass('6'); // then line by line, only for what was missed
  return { sure: one.sure, words: [...one.words, ...two.words.filter(w => w.sure > 55 && /[\p{L}\p{N}]/u.test(w.text) && !one.words.some(o => hits(o, w)))] };
}
async function ocrPage(img, w, h, say, size = 1, known = 0) {
  let best = await ocrCanvas(forOcr(img, w, h, known, size), say); best.turn = known; if (size !== 1) return best;
  if (best.sure < 55 || best.words.length < 8) for (const turn of [90, 270, 180]) { const next = await ocrCanvas(forOcr(img, w, h, turn), say); next.turn = turn; if (next.words.length >= 8 && next.sure > best.sure) best = next; if (best.sure > 75) break; } // a photo taken sideways
  return best;
}
const loadImage = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('This picture could not be opened. Use JPG, PNG or PDF.')); i.src = src; });

async function pagesOfPdf(bytes, say) {
  const pdf = await loadPdf(); let doc;
  try { doc = await pdf.getDocument({ data: bytes, isEvalSupported: false }).promise; } catch (e) { throw new Error(e.name === 'PasswordException' ? 'This PDF has a password. Remove it and try again.' : 'This PDF could not be opened.'); }
  const pages = []; const count = Math.min(doc.numPages, MAX_BILL_PAGES);
  for (let n = 1; n <= count; n++) {
    const page = await doc.getPage(n), view = page.getViewport({ scale: 1 }), text = await page.getTextContent();
    const words = text.items.filter(i => i.str && i.str.trim()).map(i => { const t = pdf.Util.transform(view.transform, i.transform), h = Math.hypot(t[2], t[3]) || i.height || 10; return { text: i.str, x0: t[4], x1: t[4] + i.width, y0: t[5] - h * 0.8, y1: t[5] + h * 0.2 }; });
    if (words.reduce((s, w) => s + w.text.length, 0) > 40) { pages.push({ words }); continue; }
    const big = page.getViewport({ scale: Math.min(3, 2200 / view.width) }), c = document.createElement('canvas'); c.width = big.width; c.height = big.height; await page.render({ canvasContext: c.getContext('2d'), viewport: big }).promise; // a scan inside a PDF
    pages.push(await ocrPage(c, c.width, c.height, p => say(`Reading page ${n} of ${count}: ${p}%`)));
  }
  const more = doc.numPages > count; await doc.destroy(); return { pages, more };
}

// files: File objects just chosen, or files already saved on the record ({ name, data })
async function scanBill(files, ourGstin, say) {
  say('Opening the bill...'); const pages = [], again = []; let more = false;
  for (const f of files) {
    const name = f.name || '', url = f.data || URL.createObjectURL(f);
    try {
      if (/\.pdf$/i.test(name) || f.type === 'application/pdf') { const r = await pagesOfPdf(new Uint8Array(await (await fetch(url)).arrayBuffer()), say); pages.push(...r.pages); more = more || r.more; }
      else { const img = await loadImage(url); const n = pages.length; pages.push(await ocrPage(img, img.naturalWidth, img.naturalHeight, p => say(`Reading the photo: ${p}%`))); again.push(size => ocrPage(img, img.naturalWidth, img.naturalHeight, p => say(`Checking the photo again: ${p}%`), size, pages[n].turn)); }
    } finally { if (!f.data) URL.revokeObjectURL(url); }
  }
  let bill = parseBill(pages, ourGstin);
  // A photo that does not add up, or with something missing, is read again at another size. The reading that adds up is kept.
  const good = b => (b.fits ? 8 : 0) + (b.fits && b.clear ? 4 : 0) + (b.total ? 1 : 0) + Math.min(b.items.length, 3) / 3, full = b => b.supplier && b.gstin && b.billNo && b.date;
  if (again.length && again.length === pages.length && again.length < 3) for (const size of [0.72, 1.3]) {
    if ((good(bill) >= 13 && full(bill)) || (bill.hand && size === 1.3)) break; const next = []; for (const read of again) next.push(await read(size)); const other = parseBill(next, ourGstin), [a, b] = good(other) > good(bill) ? [other, bill] : [bill, other];
    for (const [k, text] of [['supplier', 'Supplier name not found.'], ['gstin', 'Supplier GSTIN not found.'], ['billNo', 'Bill number not found.'], ['date', 'Bill date not found.']]) if (!a[k] && b[k]) { a[k] = b[k]; a.problems.splice(0, a.problems.length, ...a.problems.filter(p => p !== text)); }
    bill = a;
  }
  bill.text = pages.flatMap(p => p.words.map(w => w.text)).join(' ').slice(0, 4000);
 bill.photo = pages.some(p => p.sure !== undefined); const low = pages.filter(p => p.sure !== undefined && p.sure < 65).length;
  if (low && !bill.hand) bill.problems.unshift('The photo is not very clear, so check every value.'); if (more) bill.problems.push(`Only the first ${MAX_BILL_PAGES} pages were read.`);
  return bill;
}
const canScan = f => /\.(pdf|jpe?g|png|webp)$/i.test(f.name || '') || /^(application\/pdf|image\/)/.test(f.type || '');

// Large PDFs are saved as pictures of their pages, so that they fit.
async function pdfAsPhotos(file) {
  const pdf = await loadPdf(), doc = await pdf.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise, out = [];
  for (let n = 1; n <= Math.min(doc.numPages, 3); n++) { const page = await doc.getPage(n), v0 = page.getViewport({ scale: 1 }), v = page.getViewport({ scale: 1400 / Math.max(v0.width, v0.height) }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height; await page.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; out.push({ name: file.name.replace(/\.pdf$/i, '') + (doc.numPages > 1 ? `-page-${n}` : '') + '.jpg', image: true, data: smallJpeg(c) }); }
  await doc.destroy(); return out;
}
function smallJpeg(canvas) { let q = 0.8, data; do { data = canvas.toDataURL('image/jpeg', q); q -= 0.12; } while (data.length > MAX_FILE_KB * 1370 && q > 0.3); return data; }
