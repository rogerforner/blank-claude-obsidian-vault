---
name: tarea-planificar
description: "Úsala cuando la tarea no sea trivial (varios ficheros, forma de trabajar nueva o premisas sin comprobar): el planificador escribe el plan en la carpeta de trabajo de la tarea y cada tanda la ejecuta una ejecutora, una tras otra."
---

# Planificar y ejecutar una tarea por tandas

1. Crea `trabajo/<id>/` en la carpeta del área (`<id>` = id de la tarea en tareas.db).
2. Lanza el subagente `planificador` con un encargo corto: id de la tarea, qué hay que conseguir, qué leer (la columna `leer`; `tareas.mjs ver <id>`), y que escriba `trabajo/<id>/plan.md`. Al volver, `git status --short` debe mostrar solo ese fichero.
3. Lee el resumen y el plan. Si trae premisas falsas, corrige el encargo (y `tareas.mjs cambiar <id> --contexto … --siguiente …`) antes de ejecutar nada.
4. Por cada tanda, en orden: lanza el subagente que marca su columna Ejecuta (`ejecutora-mecanica`, `ejecutora` o `ejecutora-dura`) con el texto de esa tanda del plan; revisa su informe y el diff. Escalera: si falla de forma verificada (la comprobación no pasa), repite una vez con el escalón siguiente (mecanica → ejecutora → ejecutora-dura); si se saltó ficheros o pruebas, repite en el mismo escalón con instrucciones más precisas. Si tras el escalón más alto sigue sin pasar, no sigas: nota de bloqueo en la tarea. Las tandas `revisor` devuelven hallazgos: arréglalos antes de cerrar. Una ejecutora a la vez salvo tandas independientes en worktrees.
5. Al cerrar cada tanda o bloque: `tareas.mjs nota <id> "tanda N hecha: …"` y commit por pathspec de los ficheros de la tanda (`git add <rutas>` y `git commit -m "…" -- <rutas>`).
6. Tanda que llega a una puerta humana (entregar fuera, dinero, firmar, irreversible): para, `tareas.mjs cambiar <id> --estado espera_director --quien director --siguiente "…"` y avisa.
7. Plan terminado y comprobado: skill `tarea-cerrar` (borra `trabajo/<id>/` con el plan).
