// Зөвхөн QR кодыг (хүрээ, бичвэргүй) тусад нь гаргана: PNG 1200×1200 + SVG.
//   node scripts/make-qr-only.mjs <sokh_id>
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { createElement } from 'react'; import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react'; import puppeteer from 'puppeteer';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const id = parseInt(process.argv[2], 10); if (!(id > 0)) { console.error('sokh_id?'); process.exit(1); }
const url = `${process.env.SITE_URL || 'https://www.khotol.com'}/register?sokh=${id}`;
const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value: url, size: 1040, level: 'M', marginSize: 0, fgColor: '#000000', bgColor: '#ffffff' }));
const dir = path.join(ROOT, 'docs', 'onboarding', `sokh-${id}`); fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'qr-only.svg'), svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '));
const b = await puppeteer.launch(); const p = await b.newPage(); await p.setViewport({ width: 1200, height: 1200 });
await p.setContent(`<body style="margin:0;background:#fff;display:grid;place-items:center;width:1200px;height:1200px">${svg}</body>`);
await p.screenshot({ path: path.join(dir, 'qr-only.png') }); await b.close();
console.log(url, '→', path.join(dir, 'qr-only.png'));
