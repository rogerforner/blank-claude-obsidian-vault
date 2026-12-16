# ejemplo/area

Área de ejemplo: enseña cómo es un área; renómbrala o bórrala al crear las tuyas (skill `area-nueva`). Todo lo que sigue es un ejemplo marcado como tal: un área que lleva un equipo (un router, un NAS, una impresora) y su documentación.

## Reglas propias
Ejemplos; cámbialos por los tuyos. Las reglas comunes ya están en el AGENTS.md de la raíz y no se repiten.
- **Fuente primaria**: el manual del fabricante (en `fuentes/`) y lo medido en el propio equipo; si una nota lo contradice, se corrige la nota.
- **Equipo de solo lectura** (ejemplo): el equipo no se escribe por ninguna vía; sus ajustes los cambia solo quien lo instaló. Lo que se vea mal va al director.
- Números de serie, IP y consumos: aquí sin seudonimizar, pero no salen de la máquina.

## Fronteras
Lo que es de otra área se le pasa con `node ../../sistema/tareas.mjs nueva --area <otra>`: la necesidad (qué, dónde, para qué), sin diseño, y aviso por el canal.
| Dónde se hace el arreglo | De quién es |
|---|---|
| El equipo y su documentación | aquí |
| La red a la que se conecta (ejemplo) | `<espacio>/<otra>` |

## Dónde está cada cosa
- `docs/`: documentación viva para operar sin IA: qué hay, cómo se usa, cómo se comprueba, cómo se arregla.
- `fuentes/`: originales intocables sin datos personales (manuales, fichas, planos). Los que tienen datos personales viven en el Archivo, fuera del vault.
- `seudo/`: copias seudonimizadas de originales del Archivo (`node ../../sistema/seudonimizar.mjs --archivo "<ruta>"`).
- `scripts/`: scripts propios, cada uno con `--prueba` y `--ayuda` (skill `script-nuevo`).
