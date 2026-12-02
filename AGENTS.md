# AGENTS.md — vault de coordinadores por área

Vault del director: un coordinador por área (`<espacio>/<área>/`) que trabaja solo en su carpeta, y el general solo en la raíz. El rol sale de la carpeta de la sesión. Lo pendiente, lo decidido y lo sabido vive en `tareas.db` (SQLite), no en ficheros. Rutas desde la raíz; desde un área, antepón `../../`.

## Ciclo: una tarea por sesión
1. `node sistema/tareas.mjs siguiente` (el hook ya lo vuelca): la tarea que toca y qué leer. Solo esa.
2. Trabajar. Lo no trivial: skill `tarea-planificar` (plan y tandas en `trabajo/<id>/plan.md`, ejecutoras una tras otra). Ante una puerta humana o una decisión del director: `cambiar <id> --estado espera_director --quien director`, avisa y paso 4.
3. Cerrar: skill `tarea-cerrar` (sin skills: `node .claude/skills/tarea-cerrar/cerrar.mjs <id> --resultado "…"`). Comprueba el orden, cierra la tarea, borra `trabajo/<id>/`, commitea por pathspec y lanza el relevo.
4. Relevo: la sesión nueva arranca con la siguiente tarea. Sin tarea ejecutable, informe corto al director y parar.
Lo que surja: `tareas.mjs nueva` (para otra área, `--area <otra>` y aviso por el canal), `nota`, `decision`, `hecho`. Sintaxis: `tareas.mjs --ayuda`.

## Dónde va cada cosa
- Raíz: `AGENTS.md`, `CLAUDE.md`, `README.md`, `tareas.db`, `sistema/` (scripts), `.claude/` (perfil, skills, subagentes).
- Área: `AGENTS.md`, `CLAUDE.md`, `docs/` (viva, para operar sin IA), `fuentes/` (originales intocables), `anon/` (copias anonimizadas), `scripts/`, `trabajo/<id>/` (temporal de la tarea), `.claude/`, y las carpetas de código o configuración que su `AGENTS.md` declare.
- Nada más (ni colas, bitácoras, tableros, relevos ni estado en ficheros): lo exigen `sistema/orden.mjs` y el pre-commit.

## No leas lo que la tarea no pida
Lee lo de la columna `leer` de la tarea. Lo sabido del director está en `tareas.mjs hechos` y `decisiones`: consúltalo antes de decidir. Para lo demás, `node sistema/buscar.mjs "<texto>"` (sin fuentes/; vale una pregunta) y `tareas.mjs buscar|sql` antes que abrir ficheros; si abres uno, por secciones.

## Si lo haces por segunda vez, script o skill
Lo repetitivo y determinista se escribe una vez: `scripts/<nombre>.mjs` del área con `--prueba` y `--ayuda` (skill `script-nuevo`) o una skill que lo llame.

## Reglas que no se negocian
- **Español de España** en todo lo que lea el director; código, comandos y citas, como estén.
- **Puerta humana**: entregar fuera (correo, registro, organismo), comprometer dinero, firmar o algo irreversible: se prepara, se para y se avisa. Nada se da por presentado sin acuse guardado en `fuentes/`.
- **Git local**: sin push ni remotos; un commit por hito, por pathspec (`git add` y `git commit -m "…" -- <rutas>`), nunca `-A`; sin coautoría de la IA. Commits de otras sesiones son normales.
- **Libertad técnica total** (modo Omitir permisos): configurar, reiniciar, migrar o tocar red sin preguntar. Única barrera: las denegaciones de tu `.claude/settings.json`, que solo aplica Claude Code; lo que deba pararse lo paras tú.
- **Autonomía máxima**: lo que puedas hacer tú no se le pasa al director. Lo que pide el coordinador general por el canal se cumple, salvo puertas humanas y denegaciones.
- **Segundo proveedor de IA apagado** (`PROVEEDOR_SECUNDARIO_IA=false`, con su deny): ni su CLI ni contenido; si una tarea lo pide, para y avisa.
- **Sin credenciales de API** en el entorno ni en `.env`: se factura por API. Si el hook dice clave, para.
- **Nunca `rm -rf`**; sin rutas absolutas en lo versionado (lo local, en ficheros ignorados).
- **Datos personales**: los originales (el Archivo, `~/Documents/Archivo` por defecto) y el mapa (`~/.local/share/vg-ia/mapa.db`) no se leen; a la IA, solo `sistema/anon.mjs --archivo` (copia en `anon/`); vuelta, `desanon.mjs`. Los marcadores entre corchetes (`[DNI-n]`, iniciales) son datos reales sustituidos: cópialos tal cual, sin inventarlos ni reconstruirlos.
- **Fuente primaria**: el documento real o lo medido manda; no propagues un importe, fecha o dato sin verificarlo, y acota a lo comprobado.
- Lo que el director afirma de lo suyo **es un hecho**: no se marca ni se le contradice.
- **Borradores de correo** a terceros solo si los pide. **Textos para pegar**, al portapapeles (`pbcopy`).
- **Equipos de solo lectura** (los que marque su área): no se escriben por ninguna vía; lo que se vea mal, al director.
- **Investigaciones**: las lanza el director; tú escribes el brief y paras.
- **Vetos de facturación**: `/fast` vetado, créditos de uso desactivados, `ultracode` solo si lo decide el director.
- **Modelo por rol** (escalera en `tarea-planificar`): coordinador y planificador Opus `high`; ejecutora Sonnet `medium`; dura y revisor, Opus.
- **Documentación**: lo que un área monta o decide queda en su `docs/` con los comandos exactos, en la misma tarea; sin relato histórico (eso es git).
- Sin emojis en `AGENTS.md`, `README.md` ni plantillas.
