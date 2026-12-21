#!/usr/bin/env node
// Builds the English and Arabic portfolio PDFs from the site itself.
//
//  * Content : read straight from the site's built bundle (assets/index-*.js),
//              so the PDFs always match what the website shows.
//  * Logo    : brand/Looped-Fa-symbol-color.svg (the symbol only, no name next to it).
//  * Fonts   : the same IBM Plex Sans Arabic / Plus Jakarta Sans files the site ships.
//  * Renderer: headless Chrome (no npm dependencies).
//
// Usage:  node scripts/build-pdfs.mjs [--out <dir>]      (default output: downloads/)
// Chrome: set CHROME_PATH, otherwise google-chrome / chromium are auto-detected.

import { readFileSync, writeFileSync, mkdirSync, rmSync, statSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outArg = process.argv.indexOf('--out');
const outDir = outArg > -1 ? resolve(process.argv[outArg + 1]) : join(root, 'downloads');
const buildDir = join(root, '.cv-build');

/* ------------------------------------------------------------------ data */

// The files the live page actually loads (index.html is the source of truth).
function siteAsset(kind) {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const re = kind === 'js' ? /src="\.?\/?(assets\/index-[^"]+\.js)"/ : /href="\.?\/?(assets\/index-[^"]+\.css)"/;
  const m = html.match(re);
  if (!m) throw new Error(`index.html does not reference an assets/index-*.${kind} file`);
  return join(root, m[1]);
}

function loadSiteData() {
  const js = readFileSync(siteAsset('js'), 'utf8');

  // The bundle declares the content as:  P={name:..},C={..},...,F={person:P,contact:C,...}
  // Minified names change between builds, so locate them through the stable key names.
  const m = js.match(/([\w$]+)=\{person:([\w$]+),contact:/);
  if (!m) throw new Error('Could not find the portfolio data object in the site bundle');
  const first = js.indexOf(`${m[2]}={name:{en:`);
  if (first < 0 || first > m.index) throw new Error('Could not find the start of the portfolio data');
  const end = js.indexOf('}', m.index) + 1;
  const data = new Function(`"use strict";const ${js.slice(first, end)};return ${m[1]};`)();
  for (const k of ['person', 'contact', 'summary', 'highlights', 'experience', 'projects', 'skills', 'education', 'certifications', 'languages']) {
    if (!(k in data)) throw new Error(`Portfolio data is missing "${k}"`);
  }
  return data;
}

function fontFaces() {
  const css = readFileSync(siteAsset('css'), 'utf8');
  return (css.match(/@font-face\{[^}]*\}/g) || [])
    .filter((b) => /Plus Jakarta Sans|IBM Plex Sans Arabic/.test(b) && /url\(\.\//.test(b))
    .map((b) => b.replace(/url\(\.\//g, 'url(../assets/'))
    .join('\n');
}

/* -------------------------------------------------------------- template */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ltr = (s) => `<bdi dir="ltr">${esc(s)}</bdi>`;

const LABELS = {
  en: {
    eyebrow: 'PORTFOLIO · RIYADH', summary: 'Professional summary', experience: 'Experience',
    projects: 'Selected projects', skills: 'Skills', education: 'Education & certifications',
    languages: 'Languages', email: 'Email', phone: 'Phone', linkedin: 'LinkedIn', github: 'GitHub',
    edu: 'EDUCATION', cert: 'CERTIFICATIONS', title: 'Portfolio',
  },
  ar: {
    eyebrow: 'الملف المهني · الرياض', summary: 'الملخص المهني', experience: 'الخبرة',
    projects: 'مشاريع مختارة', skills: 'المهارات', education: 'التعليم والشهادات',
    languages: 'اللغات', email: 'البريد الإلكتروني', phone: 'الهاتف', linkedin: 'لينكدإن', github: 'جيت هب',
    edu: 'التعليم', cert: 'الشهادات', title: 'الملف المهني',
  },
};

// Colours taken from the site's own light (:root) and dark (.dark) themes.
const THEMES = {
  light: { page: '#ffffff', ink: '#182620', subtle: '#69766f', line: '#d9ded7', raised: '#fffefa', tint: '#eef6f1', chip: '#f1f2ee', chipInk: '#44524a', emerald: '#10b981', emeraldD: '#0b7a56', amber: '#f59e0b', amberD: '#b45309' },
  dark: { page: '#111b16', ink: '#f0ede6', subtle: '#a3b1a8', line: '#2c3a32', raised: '#17231d', tint: '#1a2a22', chip: '#26312c', chipInk: '#cdd6d0', emerald: '#23c78b', emeraldD: '#23c78b', amber: '#f59e0b', amberD: '#f5b324' },
};
const themeVars = (t) => `:root{--page:${t.page};--ink:${t.ink};--subtle:${t.subtle};--line:${t.line};--raised:${t.raised};--tint:${t.tint};--chip:${t.chip};--chip-ink:${t.chipInk};--emerald:${t.emerald};--emerald-d:${t.emeraldD};--amber:${t.amber};--amber-d:${t.amberD}}`;

const BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact;background:var(--page)}
@page{size:A4;margin:12mm 13mm}
body{color:var(--ink);font-size:9.4pt;line-height:1.55;background:var(--page)}
html[lang=en] body{font-family:'Plus Jakarta Sans','IBM Plex Sans Arabic',sans-serif}
html[lang=ar] body{font-family:'IBM Plex Sans Arabic','Plus Jakarta Sans',sans-serif}
[dir=rtl] *{letter-spacing:0!important;text-transform:none!important}
a{color:inherit;text-decoration:none}
.top{display:flex;justify-content:space-between;align-items:center;gap:20px;padding-bottom:12px;border-bottom:1px solid var(--line)}
.logo{height:44px;width:auto;display:block}
.contacts{display:grid;grid-template-columns:auto auto;gap:7px 30px}
.contacts .k{font-size:6.4pt;letter-spacing:.1em;text-transform:uppercase;color:var(--subtle)}
.contacts .v{font-size:8pt;font-weight:500}
.eyebrow{margin-top:16px;font-size:7pt;letter-spacing:.16em;font-weight:600;color:var(--emerald-d)}
h1{font-size:31pt;line-height:1.12;font-weight:700;margin:5px 0 3px;letter-spacing:-.015em}
.role{font-size:13pt;font-weight:600;color:var(--emerald-d)}
.loc{color:var(--subtle);font-size:8.5pt;margin-top:2px}
.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0 4px}
.metric{background:var(--tint);border-top:2px solid var(--ink);padding:8px 11px;break-inside:avoid}
.metric b{display:block;font-size:20pt;line-height:1.15;font-weight:700}
.metric span{display:block;font-size:7.6pt;font-weight:600}
.metric small{display:block;font-size:6.8pt;color:var(--subtle)}
h2{font-size:13pt;font-weight:700;margin:19px 0 9px;padding-inline-start:9px;border-inline-start:3px solid var(--amber);line-height:1.25;break-after:avoid}
.summary{font-size:9.4pt;line-height:1.7}
.item{border:1px solid var(--line);background:var(--raised);border-radius:4px;padding:9px 13px 8px;margin-bottom:9px;break-inside:avoid}
.item-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.item h3{font-size:10.4pt;font-weight:700;line-height:1.35}
.date{font-size:7.8pt;font-weight:700;color:var(--emerald-d);white-space:nowrap}
.org{font-size:8pt;color:var(--subtle);margin:1px 0 5px}
ul{list-style:none}
li{position:relative;padding-inline-start:13px;margin-bottom:3px}
li::before{content:"";position:absolute;inset-inline-start:2px;top:.62em;width:4px;height:4px;border-radius:50%;background:var(--amber)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:9px}
.proj{border:1px solid var(--line);background:var(--raised);border-radius:4px;padding:9px 11px;break-inside:avoid;font-size:8.4pt;line-height:1.5}
.proj .g{font-size:6.8pt;font-weight:700;color:var(--emerald-d);letter-spacing:.03em}
.proj h3{font-size:10pt;font-weight:700;margin:2px 0 4px}
.proj p+p{margin-top:3px}
.proj .lnk{display:inline-block;margin-top:4px;color:var(--emerald-d);font-weight:600}
.tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.tag{font-size:6.8pt;background:var(--chip);border:1px solid var(--line);border-radius:3px;padding:1px 6px;color:var(--chip-ink)}
.skills{display:grid;grid-template-columns:repeat(3,1fr);gap:9px}
.skill{background:var(--tint);border-radius:4px;padding:9px 11px;break-inside:avoid;font-size:8.2pt;line-height:1.6}
.skill h3{font-size:9pt;font-weight:700;color:var(--emerald-d);margin-bottom:3px}
.cred{border:1px solid var(--line);background:var(--raised);border-radius:4px;padding:9px 13px;break-inside:avoid}
.cred .k{font-size:6.6pt;font-weight:700;letter-spacing:.1em;color:var(--amber-d);margin-bottom:2px}
.cred h3{font-size:10.4pt;font-weight:700;margin-bottom:2px}
.cred p{font-size:8.3pt;color:var(--subtle);line-height:1.5}
.chips{display:flex;flex-wrap:wrap;gap:7px}
.chip{background:var(--chip);border-radius:4px;padding:3px 11px;font-size:8.4pt}
.chip b{font-weight:700;margin-inline-end:14px}
.chip span{color:var(--subtle)}
.foot{margin-top:20px;padding-top:8px;border-top:1px solid var(--line);display:flex;justify-content:space-between;gap:12px;font-size:7pt;color:var(--subtle)}
`;

function render(D, lang, theme) {
  const L = LABELS[lang];
  const ar = lang === 'ar';
  const { person, contact } = D;
  const linkedin = new URL(contact.linkedin).pathname.replace(/^\/|\/$/g, '');
  const github = new URL(contact.github).host + new URL(contact.github).pathname.replace(/\/$/, '');

  const contactCell = (k, v, href) =>
    `<div><div class="k">${esc(k)}</div><div class="v"><a href="${esc(href)}">${ltr(v)}</a></div></div>`;

  const experience = D.experience.map((e) => `
    <article class="item">
      <div class="item-h"><h3>${esc(e.role[lang])}</h3><span class="date">${ltr(ar ? e.datesAr : e.dates)}</span></div>
      <div class="org">${esc(e.organization[lang])} · ${esc(e.place[lang])}</div>
      <ul>${e.bullets[lang].map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
    </article>`).join('');

  const projects = D.projects.map((p) => `
    <article class="proj">
      <div class="g">${esc(p.group[lang])}</div>
      <h3>${esc(p.title[lang])}</h3>
      <p>${esc(p.summary[lang])}</p>
      <p>${esc(p.details[lang])}</p>
      ${p.link ? `<a class="lnk" href="${esc(p.link)}">${ltr(p.link.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>` : ''}
      ${p.tags?.length ? `<div class="tags">${p.tags.map((t) => `<span class="tag">${ltr(t)}</span>`).join('')}</div>` : ''}
    </article>`).join('');

  const skills = D.skills.map((s) => `
    <article class="skill"><h3>${esc(s.title[lang])}</h3>${(ar ? s.itemsAr : s.items).map((i) => `<bdi>${esc(i)}</bdi>`).join(' · ')}</article>`).join('');

  const edu = D.education;
  const credentials = `
    <article class="cred"><div class="k">${L.edu}</div><h3>${esc(edu.degree[lang])}</h3>
      <p>${esc(edu.school[lang])}<br>${esc(edu.place[lang])}<br>${ltr(edu.dates)}</p></article>
    ${D.certifications.map((c) => `
    <article class="cred"><div class="k">${L.cert}</div><h3>${esc(c.title[lang])}</h3>
      <p>${esc(c.organization[lang])}<br>${esc(c.place[lang])}</p></article>`).join('')}`;

  const languages = D.languages.map((l) => `<span class="chip"><b>${esc(l.name[lang])}</b><span>${esc(l.level[lang])}</span></span>`).join('');

  return `<!doctype html>
<html lang="${lang}" dir="${ar ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8"><title>${esc(person.name[lang])} — ${L.title}</title>
<style>${fontFaces()}${themeVars(THEMES[theme])}${BASE_CSS}</style></head>
<body>
  <header class="top">
    <img class="logo" src="../brand/Looped-Fa-symbol-color.svg" alt="">
    <div class="contacts">
      ${contactCell(L.email, contact.email, `mailto:${contact.email}`)}
      ${contactCell(L.phone, contact.phone, `tel:${contact.phone}`)}
      ${contactCell(L.linkedin, linkedin, contact.linkedin)}
      ${contactCell(L.github, github, contact.github)}
    </div>
  </header>
  <div class="eyebrow">${esc(L.eyebrow)}</div>
  <h1>${esc(person.name[lang])}</h1>
  <div class="role">${esc(person.headline[lang])}</div>
  <div class="loc">${esc(person.location[lang])}</div>
  <section class="metrics">${D.highlights.map((h) => `
    <div class="metric"><b>${ltr(h.value)}</b><span>${esc(h.label[lang])}</span><small>${esc(h.context[lang])}</small></div>`).join('')}</section>
  <h2>${L.summary}</h2><p class="summary">${esc(D.summary[lang])}</p>
  <h2>${L.experience}</h2>${experience}
  <h2>${L.projects}</h2><div class="grid2">${projects}</div>
  <h2>${L.skills}</h2><div class="skills">${skills}</div>
  <h2>${L.education}</h2><div class="grid2">${credentials}</div>
  <h2>${L.languages}</h2><div class="chips">${languages}</div>
  <footer class="foot"><span>${esc(person.name[lang])} · ${esc(person.headline[lang])}</span><span>${ltr(contact.email)}</span></footer>
</body></html>`;
}

/* ---------------------------------------------------------------- chrome */

function findChrome() {
  const candidates = [process.env.CHROME_PATH, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].filter(Boolean);
  for (const c of candidates) {
    try { execFileSync(c, ['--version'], { stdio: 'pipe' }); return c; } catch { /* try next */ }
  }
  throw new Error('Chrome/Chromium not found. Install it or set CHROME_PATH.');
}

function toPdf(chrome, htmlFile, pdfFile) {
  const profile = mkdtempSync(join(tmpdir(), 'cv-chrome-'));
  try {
    execFileSync(chrome, [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
      '--allow-file-access-from-files', '--no-pdf-header-footer', '--virtual-time-budget=6000',
      `--user-data-dir=${profile}`, `--print-to-pdf=${pdfFile}`, pathToFileURL(htmlFile).href,
    ], { stdio: 'pipe', timeout: 120000 });
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
  const size = statSync(pdfFile).size;
  if (size < 20000) throw new Error(`${pdfFile} looks too small (${size} bytes)`);
  return size;
}

/* ------------------------------------------------------------------ main */

const data = loadSiteData();
const chrome = findChrome();
rmSync(buildDir, { recursive: true, force: true });
mkdirSync(buildDir, { recursive: true });
mkdirSync(outDir, { recursive: true });
try {
  // Light files keep the original names; dark ones add "-dark". The site picks one by its current theme.
  for (const theme of ['light', 'dark']) {
    for (const lang of ['en', 'ar']) {
      const suffix = theme === 'dark' ? '-dark' : '';
      const html = join(buildDir, `cv-${lang}${suffix}.html`);
      const pdf = join(outDir, `farid-hussein-portfolio-${lang}${suffix}.pdf`);
      writeFileSync(html, render(data, lang, theme));
      const size = toPdf(chrome, html, pdf);
      console.log(`✔ ${pdf} (${Math.round(size / 1024)} KB)`);
    }
  }
} finally {
  rmSync(buildDir, { recursive: true, force: true });
}
