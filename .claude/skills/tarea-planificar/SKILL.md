---
name: tarea-planificar
description: "Úsala cuando la tarea no sea trivial (varios ficheros, forma de trabajar nueva o premisas sin comprobar): planificas tú, con el plan en trabajo/<id>/plan.md, y lo ejecutas tú hito a hito en esta sesión; subagentes solo donde compensan."
---

# Planificar y ejecutar una tarea no trivial

1. Si hay dudas, modo plan. El plan, breve, en `trabajo/<id>/plan.md`: hitos, cada uno con su comprobación (test, comando o estado esperado). Las premisas sin comprobar se comprueban antes de cambiar nada.
2. Ejecuta tú cada hito, en orden, en esta sesión. Al cerrar uno: comprobación en verde, `tareas.mjs nota <id> "hito N: …"` y commit por pathspec (`git add <rutas>` y `git commit -m "…" -- <rutas>`).
3. Delega en un subagente solo si compensa (cada uno arranca con unos 16.000 tokens y sin tu contexto):
   - salida muy larga que no vas a releer (barridos, logs, baterías): `ejecutora-mecanica` (Haiku) o `ejecutora` (Sonnet), que devuelven un resumen;
   - trabajo independiente en paralelo, en worktrees;
   - un plan grande e incierto: `planificador`.
   Si un subagente falla de forma verificada, repite una vez en el escalón siguiente (mecanica → ejecutora → ejecutora-dura); si sigue sin pasar, nota de bloqueo.
4. Revisor: una ronda, solo antes de algo irreversible o de publicar, con la comprobación ya en verde. Solo cuentan los hallazgos con reproducción.
5. Puerta humana: para, deja opciones y recomendación en la tarea, `tareas.mjs cambiar <id> --estado espera_director --quien director --siguiente "…"` y avisa.
6. Terminado y comprobado: skill `tarea-cerrar` (borra `trabajo/<id>/` con el plan).
