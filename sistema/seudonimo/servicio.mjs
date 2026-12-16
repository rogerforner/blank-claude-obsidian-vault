#!/usr/bin/env node
// seudonimo/servicio.mjs: controla el motor de seudonimización residente (servicio.py) como agente de launchd del usuario.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bateria, afirma, tmp, limpiaTmp, ejecuta } from '../lib.mjs';

const AQUI = fileURLToPath(import.meta.url);
const PY_SERVICIO = path.join(path.dirname(AQUI), 'servicio.py');
const ETIQUETA = 'local.vg-ia.presidio';
const DATOS = () => path.join(os.homedir(), '.local', 'share', 'vg-ia');
const SOCK = () => process.env.VG_PRESIDIO_SOCK || path.join(DATOS(), 'presidio.sock');
const PYTHON = () => process.env.VG_SEUDO_PY || path.join(DATOS(), 'venv', 'bin', 'python');
const PLIST = () => path.join(os.homedir(), 'Library', 'LaunchAgents', ETIQUETA + '.plist');
const AYUDA = `Uso: node sistema/seudonimo/servicio.mjs --estado | --instalar | --desinstalar | --reiniciar | --plist | --prueba [--rojo] | --ayuda
  El motor de seudonimización (Presidio + spaCy, sistema/seudonimo/servicio.py) residente en un socket Unix solo de este usuario
  (~/.local/share/vg-ia/presidio.sock, 600), para que el filtro de privacidad vea nombres, telefonos y direcciones nuevos
  sin arrancar Python en cada llamada. Carga en unos 6 s y ocupa unos 2 GB de RAM.
  --estado      pregunta al servicio: "servicio OK (modelo, pid, RAM)" o "servicio KO: motivo" (sale 1)
  --instalar    escribe ~/Library/LaunchAgents/${ETIQUETA}.plist (arranca con la sesion y se relanza si cae) y lo carga
  --desinstalar lo descarga y borra el plist;  --reiniciar  lo relanza (launchctl kickstart -k)
  --plist       imprime el plist sin instalar nada
  Registro de launchd: ~/.local/share/vg-ia/presidio.log (solo lineas de estado; nunca textos).`;

export function plist(python = PYTHON(), servicio = PY_SERVICIO, datos = DATOS()) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${ETIQUETA}</string>
  <key>ProgramArguments</key>
  <array><string>${esc(python)}</string><string>-I</string><string>${esc(servicio)}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardErrorPath</key><string>${esc(path.join(datos, 'presidio.log'))}</string>
  <key>StandardOutPath</key><string>${esc(path.join(datos, 'presidio.log'))}</string>
</dict>
</plist>
`;
}

export function pide(peticion, ms = 3000, sock = SOCK()) {
  return new Promise((ok, ko) => {
    const c = net.connect(sock); let s = '';
    const t = setTimeout(() => { c.destroy(); ko(new Error('no responde en ' + ms + ' ms')); }, ms);
    c.on('connect', () => c.end(JSON.stringify(peticion)));
    c.on('data', (d) => { s += d; });
    c.on('end', () => { clearTimeout(t); try { ok(JSON.parse(s)); } catch { ko(new Error('respuesta que no es JSON')); } });
    c.on('error', (e) => { clearTimeout(t); ko(new Error('no esta en marcha (' + e.code + ')')); });
  });
}

async function estado() {
  try {
    const r = await pide({ op: 'ping' });
    if (!r.ok) throw new Error('respuesta inesperada');
    const rss = spawnSync('ps', ['-o', 'rss=', '-p', String(r.pid)], { encoding: 'utf8' }).stdout.trim();
    return { ok: true, texto: 'servicio OK (' + r.modelo + ', pid ' + r.pid + (rss ? ', ' + Math.round(Number(rss) / 1024) + ' MB' : '') + ')' };
  } catch (e) { return { ok: false, texto: 'servicio KO: ' + e.message + ' (node sistema/seudonimo/servicio.mjs --instalar)' }; }
}

const lc = (...a) => spawnSync('launchctl', a, { encoding: 'utf8' });
const dominio = () => 'gui/' + process.getuid();

async function principal(a) {
  if (a.includes('--ayuda') || !a.length) return console.log(AYUDA);
  if (a.includes('--prueba')) return prueba(a.includes('--rojo'));
  if (a.includes('--plist')) return process.stdout.write(plist());
  if (a.includes('--estado')) { const r = await estado(); console.log(r.texto); process.exitCode = r.ok ? 0 : 1; return; }
  if (a.includes('--instalar')) {
    if (process.platform !== 'darwin') { console.log('--instalar usa launchd (solo macOS): en otro sistema arranca a mano ' + PYTHON() + ' -I ' + PY_SERVICIO + ' (o con systemd --user)'); process.exitCode = 1; return; }
    if (!fs.existsSync(PYTHON())) { console.log('falta el entorno de Python: node sistema/instalar-seudonimizar.mjs'); process.exitCode = 1; return; }
    fs.mkdirSync(path.dirname(PLIST()), { recursive: true });
    fs.writeFileSync(PLIST(), plist());
    lc('bootout', dominio() + '/' + ETIQUETA);
    // launchd tarda en soltar el servicio tras el bootout: bootstrap seguido falla con 5 (Input/output error). Se reintenta.
    let b;
    for (let i = 0; i < 10; i++) { await new Promise((ok) => setTimeout(ok, 1500)); b = lc('bootstrap', dominio(), PLIST()); if (b.status === 0) break; }
    if (b.status !== 0) { console.log('launchctl bootstrap falla: ' + String(b.error ? b.error.message : (b.stderr || b.stdout || '')).trim()); process.exitCode = 1; return; }
    for (let i = 0; i < 40; i++) { const r = await estado(); if (r.ok) { console.log('instalado: ' + r.texto); return; } await new Promise((ok) => setTimeout(ok, 1000)); }
    console.log('instalado, pero no responde en 40 s: mira ~/.local/share/vg-ia/presidio.log'); process.exitCode = 1; return;
  }
  if (a.includes('--desinstalar')) { lc('bootout', dominio() + '/' + ETIQUETA); if (fs.existsSync(PLIST())) fs.unlinkSync(PLIST()); try { fs.unlinkSync(SOCK()); } catch { /* no estaba */ } console.log('desinstalado'); return; }
  if (a.includes('--reiniciar')) { const k = lc('kickstart', '-k', dominio() + '/' + ETIQUETA); console.log(k.status === 0 ? 'relanzado' : 'kickstart falla: ' + String(k.error ? k.error.message : (k.stderr || '')).trim()); process.exitCode = k.status === 0 ? 0 : 1; return; }
  console.log('opcion desconocida (--ayuda)'); process.exitCode = 2;
}

async function prueba(rojo) {
  const d = tmp();
  const sock = path.join(d, 's.sock');
  const casos = [
    ['plist: etiqueta, python -I, servicio, KeepAlive y registro en la carpeta de datos', () => {
      const p = plist('/py/bin/python', '/v/sistema/seudonimo/servicio.py', '/datos');
      afirma(p.includes('<string>' + ETIQUETA + '</string>') && p.includes('<string>/py/bin/python</string><string>-I</string><string>/v/sistema/seudonimo/servicio.py</string>')
        && p.includes('<key>KeepAlive</key><true/>') && p.includes('<string>/datos/presidio.log</string>'), p);
    }],
    ['--estado: KO sin servicio (sale 1); OK con uno que responde', async () => {
      const ko = ejecuta(AQUI, ['--estado'], { cwd: d, env: { VG_PRESIDIO_SOCK: sock } });
      afirma(ko.code === 1 && /servicio KO: no esta en marcha/.test(ko.out), ko.out);
      const srv = net.createServer((c) => { c.on('data', () => {}); c.on('end', () => c.end(JSON.stringify({ ok: true, modelo: 'sim', pid: process.pid }))); });
      await new Promise((ok) => srv.listen(sock, ok));
      try { const r = await pide({ op: 'ping' }, 2000, sock); afirma(r.ok && r.modelo === 'sim', JSON.stringify(r)); }
      finally { await new Promise((ok) => srv.close(ok)); }
    }],
    ['servicio.py borra el socket al recibir SIGTERM; --instalar fuera de macOS se niega sin escribir el plist', () => {
      const py = fs.readFileSync(PY_SERVICIO, 'utf8');
      afirma(/signal\.signal\(signal\.SIGTERM, salir\)/.test(py) && /os\.unlink\(ruta\)/.test(py), 'SIGTERM');
      const m = fs.readFileSync(AQUI, 'utf8');
      afirma(/process\.platform !== 'darwin'/.test(m), 'plataforma');
    }],
    ['servicio.py: no escribe el texto en ningun registro', () => {
      const py = fs.readFileSync(PY_SERVICIO, 'utf8');
      afirma(!/print\([^)]*(texto|datos|spans)/.test(py) && /"error": type\(e\).__name__/.test(py), 'servicio.py registra contenido');
    }],
  ];
  await bateria('seudonimo/servicio.mjs', casos, rojo);
  limpiaTmp(d);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(AQUI)) await principal(process.argv.slice(2));
