// Pruebas de funcionamiento: usa formularios y botones como un visitante y revisa el resultado.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';

import { fileURLToPath } from 'node:url';
import os from 'node:os';
// Uso: node pruebas/funciones.mjs   (abre las páginas directo del disco; necesita google-chrome)
// Usa los formularios y botones como un visitante y revisa el resultado. Termina con «N de M pruebas pasaron».
const root = process.argv[2] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv[3] || os.tmpdir();
const port = 9339;
const chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`, '--user-data-dir=' + path.join(base, 'yalech-pruebas-landing-pages'), 'about:blank'], { stdio: 'ignore' });
let ws, id = 0; const pending = new Map();
const send = (method, params = {}, sessionId) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });

// Próximas fechas por día de la semana (0=dom), en formato yyyy-mm-dd
const plus = (iso, n) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
// Una prueba puede llevar una fecha y hora (4º dato): la página la toma como «ahora»
const relojFalso = f => `(() => { const R = Date, dif = new R('${f}') - R.now();
  class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + dif); } static now() { return R.now() + dif; } }
  window.Date = D; })();`;
const next = (dow, plusWeeks = 1) => { const d = new Date(); d.setDate(d.getDate() + ((dow - d.getDay() + 7) % 7) + 7 * plusWeeks); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Helpers que se inyectan en la página
const HELP = `
  window.__opened = [];
  window.open = (u) => { window.__opened.push(decodeURIComponent(u)); return null; };
  window.set = (sel, v) => { const el = document.querySelector(sel); el.value = v; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); };
  window.check = (sel) => { const el = document.querySelector(sel); el.checked = true; el.dispatchEvent(new Event('change', {bubbles:true})); };
  window.submit = (sel) => document.querySelector(sel).requestSubmit();
  window.txt = (sel) => document.querySelector(sel)?.textContent.trim();
  window.vis = (sel) => { const el = document.querySelector(sel); return !!el && el.checkVisibility(); };
`;

const tests = [
  ['barberia/index.html', 'Barbería: el 24 en la noche los días se brincan el 25 y el 1 de enero; el 25 marca la fila de festivos', `
    const d = DIAS.map(clave); ({ ok: d[0] === '2026-12-26' && !d.includes('2026-12-25') && !d.includes('2027-01-01') && d.length === 6, info: d.join(' ') })`, '2026-12-24T19:30'],
  ['gimnasio/index.html', 'Gimnasio: no hay clases para apartar el 25 ni el 1 de enero', `
    const d = DIAS.map(clave); ({ ok: d[0] === '2026-12-26' && !d.includes('2027-01-01') && d.length === 6, info: d.join(' ') })`, '2026-12-24T21:00'],
  ['restaurante/index.html', 'Restaurante: el 24 en la noche dice que abre el sábado y sugiere el 26; el 1 de enero avisa que es festivo', `
    const st = txt('.status-text'), dia = form.dia.value; set('[name=dia]', '2027-01-01');
    ({ ok: st === 'Cerrado · abre el sábado' && dia === '2026-12-26' && txt('.no-hours') === 'El 1 de enero cerramos por día festivo. Elige otro día.', info: st + ' · ' + dia + ' · ' + txt('.no-hours') })`, '2026-12-24T23:30'],
  ['restaurante/index.html', 'Restaurante: el 25 dice «Día festivo · abre mañana» y marca la fila de festivos', `
    ({ ok: txt('.status-text') === 'Día festivo · abre mañana' && document.querySelector('.hours tr.is-today')?.dataset.days === 'festivo', info: txt('.status-text') })`, '2026-12-25T12:00'],
  ['inmobiliaria/index.html', 'Inmobiliaria: el 24 sugiere visitar el 26; pedir el 25 avisa y no abre WhatsApp', `
    const v = form.dia.value; set('[name=dia]', '2026-12-25'); set('[name=nombre]', 'Ana'); form.requestSubmit();
    ({ ok: v === '2026-12-26' && txt('#form-error').includes('día festivo') && __opened.length === 0, info: v + ' · ' + txt('#form-error') })`, '2026-12-24T10:00'],
  ['index.html', 'Landing pages: 9 ejemplos en 2 carruseles (4 para vender y 5 para agendar) con contador', `
    const c = [...document.querySelectorAll('.rail-count')].map(x => x.textContent.trim());
    ({ ok: document.querySelectorAll('#vender .item').length === 4 && document.querySelectorAll('#agendar .item').length === 5 && c.join() === '1 de 4,1 de 5' && !document.querySelector('.filters'), info: c.join(' | ') })`],
  ['index.html', 'Landing pages: «La quiero» en Servicio a domicilio abre el cotizador con el ejemplo', `
    document.querySelector('[data-ejemplo="Servicio a domicilio"]').click(); document.querySelector('[data-cz-next]').click(); set('.cz [name=nombre]', 'Laura'); submit('.cz form'); const m = __opened[0] || '';
    ({ ok: m.includes('Landing page') && m.includes('Servicio a domicilio') && m.includes('Laura'), info: m.split('text=')[1] })`],
  ['index.html?cotizar=landing&ejemplo=Curso', 'Landing pages: llegar con ?cotizar=landing abre el cotizador con el ejemplo', `
    ({ ok: !!document.querySelector('.cz') && document.querySelector('.cz').open !== false && document.body.textContent.includes('Curso'), info: location.search || 'sin parámetros (se limpió)' })`],
];

try {
  let info;
  for (let t = 0; t < 40; t++) { try { info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; } catch { await sleep(250); } }
  ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m); pending.delete(m.id); } });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId); await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);

  let pass = 0;
  const lista = process.env.ONLY ? tests.filter(t => t[0].includes(process.env.ONLY)) : tests;
  for (const [page, name, code, ahora] of lista) {
    const [file, q] = page.split('?');
    const falso = ahora ? await send('Page.addScriptToEvaluateOnNewDocument', { source: relojFalso(ahora) }, sessionId) : null;
    await send('Page.navigate', { url: 'file://' + path.join(root, file) + (q ? '?' + q : '') }, sessionId);
    await sleep(1500);
    await send('Runtime.evaluate', { expression: HELP }, sessionId);
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${code.trim().replace(/;?\s*\(\{/, ';return ({')} })()`, returnByValue: true, awaitPromise: true }, sessionId);
    if (falso) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: falso.identifier }, sessionId);
    const v = r.result?.value || { ok: false, info: r.exceptionDetails?.exception?.description || JSON.stringify(r).slice(0, 200) };
    if (v.ok) pass++;
    console.log(`${v.ok ? '✓' : '✗'} ${name}\n    ${v.info}`);
  }
  console.log(`\n${pass} de ${lista.length} pruebas pasaron`);
} finally { ws?.close(); chrome.kill(); }
