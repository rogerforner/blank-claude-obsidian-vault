---
name: tarea-cerrar
description: "Cierra la tarea en curso cuando su trabajo esté hecho y comprobado, o descartada. Úsala siempre para cerrar: comprueba el orden, cierra en tareas.db, borra su carpeta de trabajo, commitea por pathspec e imprime la siguiente, que se hace en esta misma sesión."
---

# Cerrar la tarea

1. Antes: la documentación del área (`docs/`) recoge lo que la tarea montó o decidió, y lo que se pidió está comprobado con su comando.
2. Lo que surja y no sea de esta tarea, a la base antes de cerrar: `node <raíz>/sistema/tareas.mjs nueva …` (otra área: `--area <otra>` y aviso por Herdr), `decision`, `hecho`.
3. Cierra con el script (desde la carpeta del área):

   ```
   node "${CLAUDE_SKILL_DIR}/cerrar.mjs" <id> --resultado "qué quedó hecho, ≤400 caracteres" [--ficheros ruta1,ruta2]
   ```

   Hace, en orden: `node sistema/orden.mjs --area <área>` (si falla, no cierra: arregla y repite); `tareas.mjs cerrar`; `git rm -r --cached` y borrado de `trabajo/<id>/`; `git add` y `git commit` por pathspec de `tareas.db`, `trabajo/<id>/` y `--ficheros` (nunca `-A`); un área añade su carpeta entera; imprime la siguiente tarea, que haces en esta misma sesión; solo con `--relevo` (contexto agotado o lo pide el director) y si queda una ejecutable, `node sistema/relevo.mjs --lanzar`. Si `trabajo/` queda vacía, también la borra.
   **El general debe declarar en `--ficheros` todo lo que su tarea cambió** (rutas separadas por comas, relativas a donde se ejecuta): nunca commitea la raíz entera, porque otra sesión puede tener trabajo a medias. Las rutas se comprueban antes de cerrar (que existan o estén en git y no sean de un área). Al final lista lo que queda sin commitear en su ámbito: si es tuyo, commitéalo por pathspec; si es de otra sesión, déjalo.
   Opciones: `--descartada`, `--mensaje "…"` (por defecto `<área> #<id>: <título>`), `--relevo` (solo si el contexto ya no da o lo pide el director; `--sin-relevo` se acepta y no hace nada).
4. Si no queda tarea ejecutable: informe corto al director y para.
5. Si el script falla después de cerrar en la base, corrige y commitea a mano por pathspec; no reabras la tarea.

## Trampas conocidas

- **`--resultado` de más de 400 caracteres**: `tareas.mjs cerrar` falla y no cierra nada. Resume antes de lanzar.
- **Una tarea caducada del área bloquea el cierre** (`orden.mjs` falla por ella, aunque sea otra): ciérrala o cambia su `--caduca` con una nota que diga por qué, y repite.
- **El general no puede poner en `--ficheros` rutas de un área**: el script se niega. Commitea esas rutas a mano por pathspec y cierra sin ellas.
- **Al director, el informe empieza por lo que necesita de él** (o «nada»), después lo hecho y, al final, lo que no se pudo comprobar y dónde se miró.

`--ayuda` y `--prueba` en el script.
