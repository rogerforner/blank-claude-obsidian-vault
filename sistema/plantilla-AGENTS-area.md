# {{area}}

{{descripcion}}
<Amplíalo en dos o tres líneas: qué cosas físicas o qué asunto lleva y para qué. Sin historia ni relato: eso es git.>

## Reglas propias
<Solo las de este área; las comunes ya están en el AGENTS.md de la raíz y no se repiten. Cada regla, una línea con su motivo si no es obvio.>
- **<Fuente primaria del área>**: <qué manda cuando una nota contradice la realidad>.
- **<Lo que se para aquí además de las puertas humanas comunes>**.
- <Datos que no se versionan y dónde van>.

## Fronteras
<Qué es de otra área y cómo se le pasa: `node ../../sistema/tareas.mjs nueva --area <otra>` con la necesidad (qué, dónde, para qué), sin diseño, y aviso por el canal.>
| Dónde se hace el arreglo | De quién es |
|---|---|
| <...> | aquí |
| <...> | `<espacio>/<otra>` |

## Dónde está cada cosa
- `docs/`: <documentación viva para operar sin IA: qué hay, cómo se usa, cómo se comprueba, cómo se arregla>.
- `fuentes/`: <originales intocables sin datos personales: manuales, fichas, planos>. Los que tienen datos personales viven en el Archivo (`~/Documents/Archivo`), fuera del vault.
- `seudo/`: copias seudonimizadas de originales del Archivo (`node ../../sistema/seudonimizar.mjs --archivo "<ruta>"`).
- `scripts/`: <scripts propios, cada uno con --prueba y --ayuda>.
- Skills: <`<nombre>` (qué hace)>, en `.claude/skills/` (y `.agents/skills`, enlace a ella, para otras IA).
- <Carpetas de código o configuración que el área opera de verdad, si las hay; orden.mjs solo acepta las declaradas aquí.>

<Máximo 3.000 bytes.>
