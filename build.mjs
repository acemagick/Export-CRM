// Builds one self-contained file: dist/index.html
import { readFileSync as rd, writeFileSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { transformSync } from 'esbuild';

const text = p => rd(p, 'utf8');
const b64 = p => rd(p).toString('base64');
const nm = 'node_modules/';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

// The files share one scope, so order matters: app.jsx starts the app and goes last.
const source = ['src/config.js', 'src/money.js', 'src/tallycore.js', 'src/tallypretend.js', 'src/tallyzip.js', 'src/localdb.js', 'src/sync.js', 'src/login.jsx', 'src/customfields.jsx', 'src/billparser.js', 'src/scan.jsx', 'src/handbill.js', 'src/products.jsx', 'src/documents.jsx', 'src/voice.jsx', 'src/entities.jsx', 'src/reports.jsx', 'src/integrations.jsx', 'src/app.jsx'].map(text).join('\n');
const app = transformSync(source, { loader: 'jsx', jsx: 'transform', target: 'es2020', charset: 'utf8' }).code;

execFileSync(process.execPath, [nm + 'tailwindcss/lib/cli.js', '-c', 'tailwind.config.cjs', '-i', 'src/tailwind.css', '-o', 'dist/tw.css', '--minify'], { stdio: 'ignore' });
const fa = nm + '@fortawesome/fontawesome-free/';
const faCss = text(fa + 'css/fontawesome.min.css') +
  [['solid-900', 'Font Awesome 6 Free', 900], ['regular-400', 'Font Awesome 6 Free', 400], ['brands-400', 'Font Awesome 6 Brands', 400]]
    .map(([f, n, w]) => `@font-face{font-family:"${n}";font-weight:${w};src:url(data:font/woff2;base64,${b64(`${fa}webfonts/fa-${f}.woff2`)}) format("woff2")}`).join('') +
  '.fa-solid{font-family:"Font Awesome 6 Free";font-weight:900}.fa-regular{font-family:"Font Awesome 6 Free";font-weight:400}.fa-brands{font-family:"Font Awesome 6 Brands";font-weight:400}' +
  // brand icon codes used by the app
  (text(fa + 'css/brands.min.css').match(/\.fa-whatsapp:before\{[^}]*\}/) || [''])[0];
const dm = `@font-face{font-family:"DM Sans";font-weight:100 1000;src:url(data:font/woff2;base64,${b64(nm + '@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2')}) format("woff2")}`;

const libs = [nm + 'react/umd/react.production.min.js', nm + 'react-dom/umd/react-dom.production.min.js', 'libraries/html2pdf.bundle.min.js', 'libraries/xlsx.full.min.js', 'libraries/emailjs.min.js', 'libraries/supabase.js'].map(text);
const script = js => `<script>${js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--')}</script>\n`;

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Export CRM</title>
<link rel="icon" type="image/png" href="${text('src/icon.txt')}">
<style>${dm}${faCss}</style><style>${text('dist/tw.css')}</style><style>${text('src/original.css')}</style><style>${text('src/extra.css')}</style>
<script>(function(){try{var v=localStorage.getItem((/[?&]demo/.test(location.search)?'exportcrm_':'xcrmlive_')+'darkMode');document.documentElement.setAttribute('data-theme',v&&JSON.parse(v)?'dark':'light');}catch(e){}})();</script>
</head><body><div id="root"></div>
${libs.map(script).join('')}${script(`(()=>{${app}\n})();`)}</body></html>`;
// The bill reader is loaded only when somebody reads a bill.
[['pdfjs-dist/legacy/build/pdf.min.mjs', ''], ['pdfjs-dist/legacy/build/pdf.worker.min.mjs', ''], ['tesseract.js/dist/tesseract.min.js', ''], ['tesseract.js/dist/worker.min.js', ''],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'core/'], ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'core/'], ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'lang/']]
  .forEach(([from, to]) => { mkdirSync('dist/scan/' + to, { recursive: true }); copyFileSync(nm + from, 'dist/scan/' + to + from.split('/').pop()); });
writeFileSync('dist/index.html', html);
import('node:fs').then(fs => { if (fs.existsSync('trial')) { mkdirSync('dist/trial', { recursive: true }); fs.readdirSync('trial').forEach(f => copyFileSync('trial/' + f, 'dist/trial/' + f)); } }); // temporary samples
rmSync('dist/tw.css'); // already inside index.html
writeFileSync('dist/_headers', '/*\n  X-Robots-Tag: noindex\n  X-Content-Type-Options: nosniff\n'); // keep the demo out of search engines
console.log('dist/index.html', (html.length / 1e6).toFixed(1) + ' MB');

// The server part (Tally link). It uses the same money rules as the screens.
const pick = n => text('src/config.js').match(new RegExp(`const ${n} = '([^']*)'`))[1];
mkdirSync('dist-worker', { recursive: true });
writeFileSync('dist-worker/worker.js', `const SUPABASE_URL = '${pick('SUPABASE_URL')}', SUPABASE_KEY = '${pick('SUPABASE_KEY')}';\n` + ['src/money.js', 'src/tallycore.js', 'src/aibill.js', 'src/aitrial.js', 'src/worker.js'].map(text).join('\n'));
