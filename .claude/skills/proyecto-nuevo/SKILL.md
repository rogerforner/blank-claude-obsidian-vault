---
name: proyecto-nuevo
description: "Úsala solo desde la raíz (coordinador general) cuando el director empiece un proyecto de código (web, app, script grande): lo prepara fuera del vault, en su propio repositorio, con el perfil ligero (sesión larga, tests como comprobación, sin filtro de privacidad ni ceremonia de tareas)."
---

# Preparar un proyecto de código

Un proyecto de código no es un área del vault: vive en su propio repositorio, fuera, y se trabaja con el perfil proyecto (`sistema/plantilla-AGENTS-proyecto.md`). Sin datos personales; si los necesita, ese trabajo va a un área del vault.

1. Prepara la carpeta (se crea si falta; la ruta, solo en el comando, nunca en lo versionado):

   ```
   node "${CLAUDE_SKILL_DIR}/nuevo.mjs" <carpeta> --nombre <nombre> --descripcion "qué es, en una línea" [--push-libre]
   ```

   `--push-libre` solo si el director autoriza el push a ese remoto; si no, el push queda denegado y es puerta humana.
2. Pestaña en Herdr con la sesión en esa carpeta: `herdr tab create --workspace <id> --cwd <carpeta> --label <nombre>` y arranque de Claude Code en ella. El vault no lleva sus tareas: van en su `TODO.md` o en issues.
3. En el vault, solo si hace falta recordarlo: `tareas.mjs hecho "Proyecto <nombre>: repositorio propio fuera del vault, perfil proyecto"` (sin la ruta).
