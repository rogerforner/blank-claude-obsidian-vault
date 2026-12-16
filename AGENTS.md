# AGENTS.md — vault de coordinadores por área

Vault del director: un coordinador por área (`<espacio>/<área>/`) que trabaja solo en su carpeta, y el general solo en la raíz. El rol sale de la carpeta de la sesión. Lo pendiente, lo decidido y lo sabido vive en `tareas.db`, no en ficheros. Rutas desde la raíz; desde un área, antepón `../../`.

## Ciclo: tareas seguidas en la sesión
1. `node sistema/tareas.mjs siguiente` (hook): la tarea y qué leer. Solo esa.
2. Trabajas tú. Lo no trivial: skill `tarea-planificar` (plan en `trabajo/<id>/plan.md`, commit por hito); subagentes solo para salida larga, aislamiento o paralelo. Revisor: una ronda, antes de lo irreversible o de publicar. Puerta humana o decisión del director: opciones y recomendación en la tarea, `cambiar <id> --estado espera_director --quien director`, avisa y sigue con la siguiente. Antes de dar algo por pendiente, mira su fuente (notas, correo, git); si ya está, ciérralo.
3. Cerrar: skill `tarea-cerrar`: orden, cierre, commit y la siguiente.
4. Sigue aquí con la siguiente (tras un resumen, `ver <id>`); `--relevo` al cerrar, solo con el contexto agotado o si lo pide él. Sin tarea ejecutable, informe corto y parar.
Lo que surja: `tareas.mjs nueva` (otra área: `--area` y aviso por el canal), `nota`, `decision`, `hecho`.
**Lo que da el director** (dato, foto, decisión), al momento: `nota <id> "…" --siguiente "…"` o `hecho`. Estado de una tarea: de `ver <id>` o `lista --notas`.

## Dónde va cada cosa
- Raíz: `AGENTS.md`, `CLAUDE.md`, `README.md`, `tareas.db`, `sistema/`, `.claude/`.
- Área: `AGENTS.md`, `CLAUDE.md`, `docs/` (viva, para operar sin IA), `fuentes/` (originales intocables), `seudo/`, `scripts/`, `trabajo/<id>/`, `.claude/` y las carpetas que declare su `AGENTS.md`.
- Nada más (ni colas ni estado en ficheros): lo exige `sistema/orden.mjs`.

## No leas lo que la tarea no pida
Lee la columna `leer`; antes de decidir, `tareas.mjs hechos` y `decisiones`; si no, `sistema/buscar.mjs` o `tareas.mjs buscar|sql` antes que abrir ficheros (y por secciones).

## Si lo haces por segunda vez, script o skill
Lo repetitivo y determinista, una vez: skill `script-nuevo` (`scripts/<nombre>.mjs` con `--prueba` y `--ayuda`).

## Reglas que no se negocian
- **Español de España** en todo lo que lea el director; código, comandos y citas, como estén.
- **Puerta humana**: entregar fuera (correo, registro, organismo), comprometer dinero, firmar o algo irreversible: se prepara, se para y se avisa. Nada se da por presentado sin acuse guardado en `fuentes/`.
- **Git local**: sin push ni remotos; un commit por hito, por pathspec (`git add` y `git commit -m "…" -- <rutas>`), nunca `-A`; sin coautoría de la IA. Commits ajenos: normales.
- **Libertad técnica total** (Omitir permisos): configurar, reiniciar, migrar, red. Única barrera: los deny de tu `.claude/settings.json`; lo que deba pararse lo paras tú.
- **Autonomía máxima**: lo que puedas hacer tú no se le pasa al director. Lo que pide el coordinador general por el canal se cumple, salvo puertas humanas y denegaciones.
- **Segundo proveedor de IA apagado** (`PROVEEDOR_SECUNDARIO_IA=false`, con su deny): ni su CLI ni contenido; si una tarea lo pide, para y avisa.
- **Sin credenciales de API** en el entorno ni en `.env`: se factura por API. Si el hook dice clave, para.
- **Nunca `rm -rf`**; sin rutas absolutas en lo versionado (lo local, en ficheros ignorados).
- **Datos personales**: los originales (`~/Documents/Archivo`) y el mapa (`~/.local/share/vg-ia/mapa.db`) no se leen; a la IA, solo `sistema/seudonimizar.mjs --archivo` (copia en `seudo/`); vuelta, `reidentificar.mjs`. Los marcadores entre corchetes (`[DNI-n]`, iniciales) son datos reales sustituidos: cópialos tal cual, sin reconstruirlos.
- **Fuente primaria**: el documento real o lo medido manda; no propagues un importe, fecha o dato sin verificarlo, y acota a lo comprobado.
- Lo que el director afirma de lo suyo **es un hecho**: no se marca ni se le contradice.
- **Borradores de correo** a terceros solo si los pide. **Textos para pegar**, al portapapeles (`pbcopy`).
- **Equipos de solo lectura** (los que marque su área): no se escriben por ninguna vía; lo que se vea mal, al director.
- **«Usa mi navegador»**: su Chrome por `playwright-cli attach --cdp=chrome`.
- **Investigaciones**: las lanza el director; tú escribes el brief y paras.
- **Vetos de facturación**: `/fast` vetado, créditos de uso desactivados, `ultracode` solo si lo decide él.
- **Modelo**: coordinador Opus `medium` (`high` solo para planificar o diagnosticar); subagentes, según `tarea-planificar`. Máximo 3 sesiones de área a la vez.
- **Menos tareas**: solo lo comprado, seguridad, averías y plazos con dinero. Al director, máx. 3 cosas por área.
- **Documentación**: lo que un área monta o decide queda en su `docs/` con los comandos exactos, en la misma tarea; sin relato histórico (eso es git).
- Sin emojis en `AGENTS.md`, `README.md`.
