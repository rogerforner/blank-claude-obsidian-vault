---
name: area-nueva
description: "Úsala solo desde la raíz (coordinador general) para crear un área: carpeta espacio/área con AGENTS.md de la plantilla, CLAUDE.md y perfil, alta en tareas.db, commit por pathspec y pestaña en Herdr."
---

# Crear un área

Solo la usa el coordinador general, desde la raíz.

1. Crea el área:

   ```
   node "${CLAUDE_SKILL_DIR}/crear.mjs" <espacio>/<área> --descripcion "qué es, en una línea" [--sesion <nombre>]
   ```

   Crea `AGENTS.md` desde `sistema/plantilla-AGENTS-area.md` (sustituye `{{area}}`, `{{descripcion}}`, `{{sesion}}`), `CLAUDE.md` (`@AGENTS.md`) y `.claude/settings.json` (el de la raíz con todos sus hooks, arranque y privacidad, apuntando a `../../sistema/`), y la da de alta con `tareas.mjs area`. No crea carpetas vacías.
2. Completa el `AGENTS.md` del área (≤3.000 bytes): qué es, sus reglas propias y las carpetas de código o configuración que opere de verdad.
3. `node sistema/orden.mjs --area <espacio>/<área>` en verde.
4. Commit por pathspec: `git add <espacio>/<área> tareas.db` y `git commit -m "área <espacio>/<área>: alta" -- <espacio>/<área> tareas.db`.
5. Su primera tarea: `tareas.mjs nueva --area <espacio>/<área> --titulo …`.
6. Pestaña en Herdr (`herdr tab create --workspace <id> --cwd "<espacio>/<área>" --label <sesion>`) y arranque de su coordinador; el prompt lo da `sistema/relevo.mjs`.
