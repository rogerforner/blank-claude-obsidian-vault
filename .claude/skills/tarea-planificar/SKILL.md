---
name: tarea-planificar
description: "Úsala cuando la tarea no sea trivial (varios ficheros, forma de trabajar nueva o premisas sin comprobar): planificas tú, con el plan en trabajo/<id>/plan.md, y lo ejecutas tú hito a hito en esta sesión."
---

# Planificar y ejecutar una tarea no trivial

Objetivo: terminar la tarea con su comprobación en verde y sin perder el hilo si la sesión se corta. El plan está en un fichero para eso, no como ritual.

1. Sin modo plan (abre un diálogo de aprobación). El plan, breve, en `trabajo/<id>/plan.md`: hitos con su criterio de terminado (test, comando o estado esperado). Las premisas que no hayas comprobado, compruébalas antes de cambiar nada.
2. Ejecuta tú los hitos en esta sesión. Al cerrar uno, `tareas.mjs nota <id> "hito N: …"` y commit por pathspec. Así, tras un resumen del contexto o un relevo, sabes dónde estabas.
3. Delega solo cuando compense: un subagente arranca sin tu contexto y con unos 16.000 tokens. Compensa con salida muy larga que no vas a releer, con trabajo independiente en paralelo (worktrees) o para buscar en mucho código (`Explore`). Para hacer cambios, `ejecutora` con el modelo que pida la dificultad.
4. Comprueba al final contra el criterio de terminado. Si algo falla, corrige con el fallo concreto delante; si tras dos intentos sigue igual, nota de bloqueo.
5. Revisor: una ronda, y solo antes de algo irreversible o de publicar. Así se evita pagar revisiones que no cambian el resultado.
6. Puerta humana: opciones y recomendación en la tarea, `tareas.mjs cambiar <id> --estado espera_director --quien director --siguiente "…"` y avisa.
7. Terminado y comprobado: skill `tarea-cerrar`.
