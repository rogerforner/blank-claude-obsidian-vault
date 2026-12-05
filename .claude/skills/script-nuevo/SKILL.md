---
name: script-nuevo
description: "Úsala cuando vayas a hacer por segunda vez una operación repetitiva y determinista: crea el script en scripts/ del área con --ayuda y --prueba, y lo apunta en el AGENTS.md del área. Lo repetido no se razona: se llama."
---

# Convertir una operación repetida en script

1. Crea el esqueleto (desde la carpeta del área):

   ```
   node "${CLAUDE_SKILL_DIR}/nuevo.mjs" <nombre> --que "lo que hace, en una línea"
   ```

   Crea `scripts/<nombre>.mjs` (Node, sin dependencias, con la batería de `sistema/lib.mjs`) y añade la línea en la sección `## Scripts` del `AGENTS.md` del área. Se niega si ya existe.
2. Rellena los `TODO`: la operación, con salida corta (si sale bien, una línea de resumen; una línea por hallazgo nuevo; lo ya revisado o el detalle, solo con `--detalle` o `--json`; nunca ficheros enteros), y un caso de prueba por comportamiento en un temporal; nada de rutas absolutas.
3. Comprueba: `node scripts/<nombre>.mjs --prueba` en verde y `--prueba --rojo` saliendo con 3 (la prueba sabe fallar).
4. Si el `AGENTS.md` del área pasa de 3.000 bytes, acórtalo.
5. Si conviene invocarlo por nombre, crea una skill en `.claude/skills/<nombre>/SKILL.md` del área que lo llame.
6. Commit por pathspec del script y del `AGENTS.md`, en la misma tarea.
