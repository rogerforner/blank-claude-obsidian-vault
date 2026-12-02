# Vault de coordinadores por área para Claude Code (método v2)

Plantilla para llevar los asuntos de una persona (su casa, sus equipos, sus papeles, sus proyectos) con Claude Code como equipo de agentes: un coordinador por área, una tarea por sesión, todo lo pendiente, decidido y sabido en una base SQLite versionada en git, y los documentos con datos personales anonimizados en local antes de que lleguen a la IA. Se lee y se edita también como vault de Obsidian.

Viene vacía: sin tareas, sin hechos ni decisiones, con el coordinador general y un área de ejemplo. A quien la usa el método lo llama **director**: es quien decide, quien cruza las puertas humanas y quien lee el resultado.

Repositorio: https://github.com/rogerforner/blank-claude-obsidian-vault

## Índice
1. [Qué es el método y por qué](#qué-es-el-método-y-por-qué)
2. [Requisitos](#requisitos)
3. [Arranque desde cero](#arranque-desde-cero)
4. [Estructura de carpetas](#estructura-de-carpetas)
5. [Ciclo de trabajo y comandos](#ciclo-de-trabajo-y-comandos)
6. [Anonimizar para la IA, paso a paso](#anonimizar-para-la-ia-paso-a-paso)
7. [Configuración recomendada y por qué](#configuración-recomendada-y-por-qué)
8. [Sesiones con Herdr](#sesiones-con-herdr)
9. [Otras herramientas del sistema](#otras-herramientas-del-sistema)

## Qué es el método y por qué

**Una tarea por sesión.** Cada sesión de Claude Code abre con una sola tarea (la que devuelve `tareas.mjs siguiente`), la hace, la cierra y se releva. Por qué: el contexto limpio cuesta menos y se equivoca menos; nada de una tarea anterior se arrastra a la siguiente, y lo que hay que recordar queda escrito en la base, no en la memoria de una conversación.

**`tareas.db` en lugar de ficheros de estado.** Tareas, notas, decisiones y hechos viven en SQLite (`tareas.db`, versionado en git y con diff legible). No hay colas, bitácoras ni tableros en Markdown: crecen, se contradicen y obligan a leerlos enteros. La base se consulta por partes (`siguiente`, `ver`, `buscar`, `sql`) y cada campo tiene un techo de caracteres, así que lo que llega al contexto es corto.

**Relevo.** Al cerrar una tarea, `tarea-cerrar` commitea por pathspec y lanza `sistema/relevo.mjs`, que abre una sesión nueva en la misma pestaña de Herdr con el prompt de arranque y cierra la vieja. Sin Herdr el relevo es a mano: cerrar la sesión y abrir otra en la misma carpeta.

**Coordinadores por área.** Cada asunto es un área (`<espacio>/<área>/`, por ejemplo `papeles/seguros` o `proyectos/web`) con su `AGENTS.md` corto, su perfil de permisos y su carpeta; su coordinador trabaja solo ahí. El coordinador general trabaja en la raíz: mantiene el sistema (`sistema/`, `.claude/`, el `AGENTS.md` común) y da de alta las áreas. Lo que un área necesita de otra se le pasa como tarea (`--area <otra>`), no se hace por ella.

**Puertas humanas.** Entregar algo fuera (un correo, un registro, un trámite), comprometer dinero, firmar o hacer algo irreversible: el agente lo prepara, para y avisa. Por qué: son las únicas decisiones que no se pueden deshacer con git.

**Planificar y ejecutar por tandas.** Lo no trivial lo planifica un subagente `planificador` (Opus) en `trabajo/<id>/plan.md` y lo ejecutan, tanda a tanda, subagentes `ejecutora` del escalón más barato que lo puede hacer bien (Haiku para lo literal, Sonnet para lo acotado, Opus para lo difícil); un `revisor` (Opus) revisa lo arriesgado. El coordinador revisa cada diff y commitea.

**El orden lo vigila un script.** `sistema/orden.mjs` comprueba la estructura, los techos de los `AGENTS.md`, que no haya rutas absolutas ni secretos en lo versionado, que `trabajo/<id>/` solo exista para tareas abiertas y que no haya tareas caducadas. El hook `pre-commit` lo corre en cada commit.

**Si se hace dos veces, se escribe un script.** Lo repetitivo y determinista va a `scripts/<nombre>.mjs` del área, con `--ayuda` y `--prueba` (skill `script-nuevo`): lo repetido no se razona, se llama.

## Requisitos

| Qué | Para qué | Obligatorio |
|---|---|---|
| macOS (probado) o Linux | Linux sirve para todo salvo lo marcado como «solo macOS» en la anonimización | sí |
| Node 26 o superior | todos los scripts (`node:sqlite`, sin dependencias de npm) | sí |
| git y `sqlite3` | historial, commits por pathspec, diff legible de `tareas.db` | sí |
| Claude Code con una suscripción (no una clave de API) | las sesiones; con clave de API se factura por uso y el hook de arranque para | sí |
| Obsidian | leer y editar el vault con comodidad | no |
| Herdr | una pestaña por coordinador y relevo automático | no |
| Python 3.12 a 3.14, poppler, `textutil` o pandoc | anonimizar documentos | solo para anonimizar |
| Python 3.12 o 3.13 (o `uv`) | búsqueda por significado (`buscar.mjs --instalar`) | no |

## Arranque desde cero

1. **Copia la plantilla** y quítale el remoto: el método trabaja en git local, sin push.
   ```
   git clone https://github.com/rogerforner/blank-claude-obsidian-vault.git mi-vault
   cd mi-vault
   git remote remove origin
   ```
2. **Configura git en este clon** (local, nunca `--global`): el guardián del orden en cada commit y el diff legible de la base.
   ```
   git config core.hooksPath sistema/git-hooks
   git config diff.sqlite.textconv "sh -c 'sqlite3 \"\$1\" \".dump areas tareas eventos decisiones hechos\"' _"
   ```
3. **Comprueba que todo responde:**
   ```
   node sistema/orden.mjs --todo        # [OK] orden (todo)
   node sistema/tareas.mjs --prueba     # cada script tiene --prueba y --ayuda
   node sistema/tareas.mjs areas        # general y ejemplo/area
   ```
4. **Haz tuyas las reglas.** Lee `AGENTS.md` (las reglas comunes: `CLAUDE.md` es un enlace a él) y `.claude/settings.json` (sección [Configuración recomendada](#configuración-recomendada-y-por-qué)). Lo propio de cada área va en el `AGENTS.md` del área, no en el de la raíz (techos: 5.000 bytes la raíz, 3.000 un área).
5. **Abre la primera sesión en la raíz** para aceptar la confianza en la carpeta (si no, las sesiones que lance el relevo se paran en ese diálogo):
   ```
   claude --dangerously-skip-permissions
   ```
   El modo Omitir permisos es el del método (ver [Configuración](#configuración-recomendada-y-por-qué)); sin la opción, Claude Code te pedirá permiso en cada paso que no esté en `allow`.
   El hook de arranque dice fecha, rol (`coordinador general`), `cuenta OK`, el estado del filtro de privacidad y la tarea siguiente. Si dice `PRIVACIDAD:`, el filtro no está listo: sigue la sección de anonimización o quita sus hooks (ver más abajo).
6. **Crea tus áreas** (desde la raíz, con la skill `area-nueva` o con su script) y retira la de ejemplo cuando ya no la necesites:
   ```
   node .claude/skills/area-nueva/crear.mjs papeles/seguros --descripcion "Seguros: pólizas, coberturas y vencimientos" --sesion seguros
   git rm -r ejemplo/area
   sqlite3 tareas.db "DELETE FROM areas WHERE area = 'ejemplo/area'"
   node sistema/orden.mjs --todo
   git add papeles/seguros tareas.db
   git commit -m "área papeles/seguros: alta; retirada el área de ejemplo" -- papeles/seguros ejemplo/area tareas.db
   ```
   El script crea `AGENTS.md` (de `sistema/plantilla-AGENTS-area.md`), `CLAUDE.md` (`@AGENTS.md`) y `.claude/settings.json` (el de la raíz, con sus hooks apuntando a `../../sistema/` y un deny para que el área no edite `sistema/`), y la da de alta en `tareas.db`. Completa su `AGENTS.md`: qué es, sus reglas propias y sus fronteras.
7. **Dale trabajo:**
   ```
   node sistema/tareas.mjs nueva --area papeles/seguros --titulo "Inventario de pólizas y vencimientos" --siguiente "Anonimizar las pólizas del Archivo y listar coberturas y fechas"
   ```
   y abre su coordinador: `cd papeles/seguros && claude --dangerously-skip-permissions`. El hook le da la tarea.
8. **Opcional:** anonimización ([paso a paso](#anonimizar-para-la-ia-paso-a-paso)), búsqueda por significado (`node sistema/buscar.mjs --instalar`) y Herdr ([sesiones](#sesiones-con-herdr)).

## Estructura de carpetas

```
.
├── AGENTS.md                 reglas comunes (techo 5.000 bytes); CLAUDE.md es un enlace a él
├── CLAUDE.md -> AGENTS.md
├── README.md                 este fichero: cómo se opera sin IA
├── LICENSE
├── tareas.db                 tareas, notas, decisiones, hechos y áreas (SQLite, versionado)
├── .gitignore                lo local de cada máquina (*.local.*, privado/, índice de búsqueda)
├── .gitattributes            diff de tareas.db como SQL
├── .agents/skills -> ../.claude/skills   las mismas skills para otras herramientas que lean AGENTS.md
├── .claude/
│   ├── settings.json         perfil del general: permisos, denegaciones, hooks, modelo
│   ├── agents/               subagentes: planificador, ejecutora-mecanica, ejecutora, ejecutora-dura, revisor, probador-ui
│   └── skills/               area-nueva, script-nuevo, tarea-cerrar, tarea-planificar
├── sistema/                  scripts comunes, cada uno con --ayuda y --prueba
│   ├── tareas.mjs            la base: siguiente, lista, ver, nueva, cambiar, cerrar, nota, decision, hecho, buscar, sql, areas
│   ├── orden.mjs             guardián del orden (lo llama el pre-commit)
│   ├── arranque.mjs          hook SessionStart: fecha, rol, cuenta, filtro de privacidad y tarea siguiente
│   ├── relevo.mjs            relevo de sesiones por Herdr
│   ├── buscar.mjs            búsqueda por palabras y por significado en docs/, scripts/ y anon/
│   ├── anon.mjs, anon/       anonimización de originales (Presidio, spaCy y reconocedores propios)
│   ├── desanon.mjs           vuelta de lo anonimizado a datos reales, fuera del vault
│   ├── privacidad/           hooks de privacidad (hook.mjs) y su lógica (filtro.mjs)
│   ├── instalar-anon.mjs     prepara la anonimización en la máquina
│   ├── evidencia.mjs         conservación de documentos web como evidencia (sellos de tiempo, Wayback)
│   ├── lib.mjs               utilidades comunes (base, rol por carpeta, batería de pruebas)
│   ├── plantilla-AGENTS-area.md
│   └── git-hooks/pre-commit
└── <espacio>/<área>/         un área (ejemplo/area/ de muestra)
    ├── AGENTS.md             qué es, reglas propias, fronteras (techo 3.000 bytes)
    ├── CLAUDE.md             @AGENTS.md
    ├── .claude/settings.json perfil del área
    ├── docs/                 documentación viva para operar sin IA, con los comandos exactos
    ├── fuentes/              originales intocables sin datos personales (manuales, fichas, acuses)
    ├── anon/                 copias anonimizadas de originales del Archivo
    ├── scripts/              scripts propios, con --ayuda y --prueba
    ├── trabajo/<id>/         temporal de una tarea abierta (plan.md); se borra al cerrarla
    └── privado/              ignorado por git: lo que no debe versionarse
```

Nada más: un fichero o carpeta fuera de este esquema hace fallar `orden.mjs` y el commit. Un área puede declarar carpetas propias de código o configuración en su `AGENTS.md` con una línea `Carpetas propias: config/, otra/`. Las carpetas `docs/`, `fuentes/`, `scripts/` y `trabajo/` nacen con su primer fichero.

## Ciclo de trabajo y comandos

1. **Arranque.** El hook `SessionStart` (`sistema/arranque.mjs`) imprime la tarea siguiente del área de la carpeta y qué leer (columna `leer`). Solo esa tarea.
2. **Trabajo.** Lo no trivial, con la skill `tarea-planificar`: plan en `trabajo/<id>/plan.md`, tandas una tras otra, nota en la tarea y commit por pathspec al cerrar cada tanda.
3. **Puerta humana o decisión del director:** `tareas.mjs cambiar <id> --estado espera_director --quien director`, aviso y cierre de la sesión.
4. **Cierre** con la skill `tarea-cerrar` (o `node .claude/skills/tarea-cerrar/cerrar.mjs <id> --resultado "…"`): comprueba el orden, cierra en la base, borra `trabajo/<id>/`, commitea por pathspec y lanza el relevo si queda tarea ejecutable.

Todo se maneja desde un terminal en la raíz (o en la carpeta de un área, que fija el área por defecto):
```
node sistema/tareas.mjs --ayuda                       # todas las órdenes
node sistema/tareas.mjs siguiente                     # lo que toca ahora en esta carpeta
node sistema/tareas.mjs lista --director              # lo que espera al director
node sistema/tareas.mjs lista --area ejemplo/area     # lo abierto de un área
node sistema/tareas.mjs ver 12                        # una tarea, con sus notas
node sistema/tareas.mjs nueva --area ejemplo/area --titulo "…" --contexto "…" --siguiente "…" --leer docs/x.md
node sistema/tareas.mjs cambiar 12 --estado pendiente --quien coordinador
node sistema/tareas.mjs nueva --titulo "Revisión mensual" --desde 2027-01-01 --caduca 2027-01-08   # periódica: siguiente no la da antes de esa fecha
node sistema/tareas.mjs nota 12 "tanda 1 hecha: …"
node sistema/tareas.mjs cerrar 12 --resultado "…"
node sistema/tareas.mjs decision "…" --porque "…"     # lo decidido
node sistema/tareas.mjs hecho "…" --area todas        # lo sabido (todas: vale para todas las áreas)
node sistema/tareas.mjs decisiones | hechos
node sistema/tareas.mjs buscar "póliza"              # texto en tareas, decisiones y hechos
node sistema/tareas.mjs sql "SELECT id, area, titulo FROM tareas WHERE estado = 'espera_director'"
```
Sin Node: `sqlite3 tareas.db` y SQL normal (tablas `areas`, `tareas`, `eventos`, `decisiones`, `hechos`). Estados: `pendiente`, `en_curso`, `bloqueada`, `espera_director`, `hecha`, `descartada`.

Comprobar y buscar:
```
node sistema/orden.mjs                      # el área de esta carpeta (en la raíz, el general)
node sistema/orden.mjs --todo               # todo el vault
node sistema/buscar.mjs "qué cubre el seguro del coche"   # por palabras y por significado; ruta:línea
```

Git:
```
git log --oneline -20                       # qué se ha hecho
git log --oneline -- ejemplo/area           # qué se ha hecho en un área
git diff HEAD~1 -- tareas.db                # cambios de la base, legibles
git restore --source=<commit> -- <ruta>     # recuperar un fichero
```
Commits por ruta (`git add <rutas>` y `git commit -m "…" -- <rutas>`), nunca `git add -A`: varias sesiones trabajan a la vez en el mismo repositorio y cada una commitea solo lo suyo.

## Anonimizar para la IA, paso a paso

Lo que lee una sesión de Claude Code viaja al proveedor. La anonimización hace que los documentos con datos personales (facturas, contratos, informes) lleguen a la IA con los identificadores sustituidos por marcadores, sin perder el contexto que la IA necesita para entenderlos.

Cómo funciona:
- Los **originales** viven en el **Archivo**, una carpeta fuera del vault (por defecto `~/Documents/Archivo`), ordenada como quieras, con una bandeja `00 Bandeja/`. Las denegaciones de `.claude/settings.json` impiden que Claude Code la lea.
- `sistema/anon.mjs` convierte un original a texto, sustituye lo que permite suplantar o tocar el dinero y escribe la copia en `<área>/anon/<nombre>.md`. Sustituye nombres por iniciales (`[A. B.]`, también los escritos en mayúsculas), DNI/NIE válidos (`[DNI-n]`, también partidos, sin el cero o con O e I leídas por OCR), tarjeta sanitaria (`[CIP-n]`), NSS, pasaporte, IBAN válido (`[IBAN-n ···1234]`), tarjetas (Luhn), pólizas y contratos (`[POL-n ···1234]`), teléfonos, correos y direcciones (`[DIR-n Población]`, también abreviadas, en mayúsculas o rurales). No toca importes, fechas, consumos ni empresas: la IA tiene que entender el documento.
- El **mapa** marcador-dato real vive en `~/.local/share/vg-ia/mapa.db` (permisos 600, directorio 700), fuera del vault y denegado a la IA. El mismo dato da siempre el mismo marcador.
- `sistema/desanon.mjs` hace la vuelta: rehidrata un texto con marcadores y lo deja en `00 Bandeja/` del Archivo (600) o en el portapapeles; nunca dentro del vault ni por la salida estándar.
- Los **hooks de privacidad** (`sistema/privacidad/`) vigilan lo que entra y sale de cada sesión (detalle más abajo).

### 1. Herramientas del sistema
```
brew install poppler          # pdftotext, para PDF (en Linux: el paquete poppler-utils)
brew install pandoc           # opcional en macOS (textutil viene de serie); en Linux, para doc, docx, rtf y odt
```
Y un Python 3.12 a 3.14 (`brew install python@3.14` o el del sistema).

### 2. Instalar el entorno (una vez por máquina)
```
node sistema/instalar-anon.mjs --comprobar   # qué hay y qué falta; no toca nada
node sistema/instalar-anon.mjs               # lo instala
```
Hace, y repite solo lo que falte: crea `~/.local/share/vg-ia/` con permisos 700; crea el venv `~/.local/share/vg-ia/venv` con `presidio-analyzer`, `presidio-anonymizer`, `spacy` y `phonenumbers`; descarga el modelo de spaCy `es_core_news_lg` (`--modelo es_core_news_md` pesa menos y acierta menos) y, si lo pides con `--modelo-ca ca_core_news_lg` (o `ca_core_news_md`), el catalán; escribe un `config.json` de ejemplo (600) si no hay; y comprueba `pdftotext`, `textutil` o pandoc, `brctl` y el Archivo. A mano sería:
```
mkdir -p ~/.local/share/vg-ia && chmod 700 ~/.local/share/vg-ia
python3.14 -m venv ~/.local/share/vg-ia/venv
~/.local/share/vg-ia/venv/bin/pip install presidio-analyzer presidio-anonymizer spacy phonenumbers
~/.local/share/vg-ia/venv/bin/python -m spacy download es_core_news_lg
~/.local/share/vg-ia/venv/bin/python -m spacy download ca_core_news_lg   # opcional: catalán
```
Catalán: si tus papeles llegan en catalán (o bilingües), instala `ca_core_news_lg`. El motor lo usa si está (si no, prueba `ca_core_news_md`; `VG_ANON_MODELO_CA=ninguno` lo apaga) junto al español; sin él, `anon.mjs` avisa en cada documento y los nombres en catalán pueden escaparse. Su licencia es GPL 3.0: se descarga en tu máquina y no se incluye en la plantilla.

### 3. Configurar (`~/.local/share/vg-ia/config.json`)
Ejemplo con datos inventados:
```json
{
  "archivo": "~/Documents/Archivo",
  "polizas": ["(?i)p[óo]liza\\s*n[ºo.]*\\s*([A-Z0-9-]{6,})"],
  "personas": ["Nombre Apellido Inventado"],
  "conservar": ["Seguros Ejemplo SL"]
}
```
- `archivo`: raíz del Archivo. Si la cambias, cambia también todas las denegaciones `Documents/Archivo` de `.claude/settings.json` (y las de cada área), o la IA podrá leer los originales.
- `polizas`: patrones extra de pólizas, contratos o números de cliente (regex de Python; con un grupo, solo se sustituye el grupo).
- `personas`: nombres que se sustituyen siempre, aunque el reconocedor no los vea (los que más se repiten en tus papeles, por ejemplo).
- `conservar`: palabras que no se tocan aunque parezcan un nombre (empresas, marcas, topónimos).

Este fichero lleva datos reales: no lo copies al vault ni lo enseñes a la IA (está denegado).

### 4. Preparar el Archivo
```
mkdir -p ~/Documents/Archivo/"00 Bandeja"
```
Ordénalo por dominios (por ejemplo `01 Hogar/`, `02 Banco/`, `03 Salud/`), con un `README.md` que diga qué va en cada uno. El nombre y la ruta de un original llegan al vault en la cabecera de su copia: no pongas datos personales en ellos (si llevan un DNI, un IBAN o un teléfono, `anon.mjs` se niega).

### 5. Comprobar
```
node sistema/anon.mjs --prueba                  # batería con documentos sintéticos (con el venv instalado)
node sistema/desanon.mjs --prueba
node sistema/privacidad/filtro.mjs --canario    # "filtro OK": sustituye un IBAN y un DNI sintéticos en memoria
node sistema/privacidad/filtro.mjs --prueba
node sistema/privacidad/hook.mjs --prueba       # falla cerrado si el filtro no carga
```
Cada batería admite `--rojo` (invierte las aserciones y tiene que salir con 3: la prueba sabe fallar).

### 6. Primer uso
Desde la carpeta del área a la que va la copia:
```
cd ejemplo/area
node ../../sistema/anon.mjs --archivo "01 Hogar/factura-luz.pdf"     # -> anon/factura-luz.md
node ../../sistema/anon.mjs --archivo "<ruta>" --area <otra área>   # a otra área
node ../../sistema/anon.mjs <fichero> --salida anon/x.md             # un fichero cualquiera
```
La copia lleva delante `origen: Archivo/<ruta>` y la fecha. El informe dice cuántas sustituciones hizo por tipo y el resultado del barrido de residuos: si tras sustituir queda un DNI/NIE (también partido o sin el cero), un IBAN, una tarjeta, un teléfono o un correo, sale 1 y no escribe la copia. Si iCloud tiene el original desalojado, lo descarga con `brctl` y espera (solo macOS).

### 7. Vuelta a datos reales
```
node sistema/desanon.mjs ejemplo/area/anon/respuesta.md                 # -> Archivo/00 Bandeja/respuesta.md (600)
node sistema/desanon.mjs ejemplo/area/anon/respuesta.md --portapapeles  # o al portapapeles (pbcopy, solo macOS)
```

### 8. Hooks de privacidad
Instalados en `.claude/settings.json` de la raíz y de cada área, todos con `onFailure: "block"`; `hook.mjs` es la entrada (solo módulos de Node, para poder fallar cerrado) y `filtro.mjs` la lógica:
- **PostToolUse** (todas las herramientas, también las de MCP): cambia en la salida DNI/NIE, IBAN, tarjeta, NSS, CIP, pólizas de `config.json` y todo dato real ya conocido del mapa por su marcador, con la misma forma de la salida.
- **UserPromptSubmit**: si tu mensaje lleva un DNI/NIE, IBAN, tarjeta, NSS o CIP real, lo retiene y dice qué marcador escribir (un hook no puede reescribir el mensaje).
- **PreToolUse** (`Edit|Write|Bash|Monitor|mcp__.*`): deniega si la IA usa un marcador que no existe en el mapa (uno inventado); rehidrata solo cuando Write o Edit escriben en `00 Bandeja/` del Archivo. `sistema/` queda exento (sus pruebas llevan marcadores de ejemplo).
- **MessageDisplay**: rehidrata los marcadores solo en tu pantalla; no toca el historial ni lo que ve el modelo, que sigue recibiendo marcadores.
- **SessionStart**: `arranque.mjs` dice `filtro OK` o una línea `PRIVACIDAD:` si el filtro falla o faltan los hooks.

Si el filtro falla, el hook falla cerrado: sustituye la salida por un aviso con la misma forma. Para desactivarlo en una avería, quita `UserPromptSubmit`, `PreToolUse`, `PostToolUse` y `MessageDisplay` de los `hooks` de cada `.claude/settings.json` (o vuelve a una versión anterior con `git restore`).

### Qué protege y qué no
Protege:
- los documentos que pasan por `anon.mjs`: la IA trabaja con la copia anonimizada, nunca con el original;
- los identificadores críticos (DNI/NIE, IBAN, tarjeta, NSS, CIP, pólizas) y todo lo ya conocido del mapa en lo que devuelve cualquier herramienta, y en tus mensajes (los retiene);
- la lectura del Archivo, del mapa y de `config.json` por Claude Code (denegaciones).

No protege:
- lo que el reconocedor no ve: un nombre raro o en un formato inesperado puede pasar; revisa las primeras copias y añádelo a `personas`;
- lo que no son identificadores: el contexto (una dirección deducible, un cargo, una situación) puede delatar a alguien;
- lo que escribes en el prompt salvo los identificadores críticos, las imágenes y lo que llega por conectores o navegador sin pasar por una herramienta filtrada;
- otras IA u otras herramientas: las denegaciones y los hooks solo los aplica Claude Code;
- lo ya enviado: leer un fichero ya lo manda al proveedor;
- un hook que pase de su tiempo (15 s) no se puede cerrar, y cada llamada suma unos 100 ms de arranque de Node.

Solo macOS: `textutil` (en Linux, pandoc), `brctl` y la descarga de originales desalojados de iCloud, `pbcopy` (`desanon.mjs --portapapeles`), las rutas de Homebrew `/opt/homebrew/bin` y la denegación de `~/Library/Mobile Documents/com~apple~CloudDocs/Documents/Archivo`.

## Configuración recomendada y por qué

### `.claude/settings.json` y perfiles
Hay un perfil por carpeta: el de la raíz (coordinador general) y uno en cada área, que crea `area-nueva` copiando el de la raíz, con los hooks apuntando a `../../sistema/` y un deny más, `Edit(//**/sistema/**)`, para que un área no toque el núcleo común. Un área puede añadir sus denegaciones (las órdenes de escritura de un equipo de solo lectura, por ejemplo). Los ajustes de cada máquina van en `settings.local.json`, ignorado por git. Las variables `env` del `settings.json` del proyecto se aplican cuando has aceptado la confianza en la carpeta.

| Ajuste | Valor | Por qué |
|---|---|---|
| `permissions.defaultMode` | `bypassPermissions` | autonomía: el agente no para a pedir permiso; la barrera son las denegaciones (se aplican en todos los modos), los hooks y las puertas humanas del `AGENTS.md`. Desde el `settings.json` del proyecto este modo no surte efecto: arranca con `claude --dangerously-skip-permissions` (lo hace el relevo) o ponlo en `~/.claude/settings.json` |
| `permissions.deny` | ver abajo | lo que no debe pasar nunca, ni en modo Omitir permisos |
| `hooks` | arranque y privacidad | rol y tarea al abrir; filtro de datos personales |
| `model`, `effortLevel` y `modelSettings` | `opus`, `high` | el coordinador decide y revisa: es donde más rinde el modelo grande. El esfuerzo de `modelSettings.<modelo>` manda sobre el general para ese modelo |
| `env.CLAUDE_CODE_SUBAGENT_MODEL` | `sonnet` | un subagente sin modelo propio no hereda Opus |
| `env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` | `1` | los subagentes no lanzan otros: el plan sale de una lectura coherente |
| `env.CLAUDE_CODE_DISABLE_FAST_MODE` | `1` | veto de `/fast` |
| `attribution` | vacío | sin coautoría de la IA en commits ni PR |
| `includeGitInstructions` | `false` | el `AGENTS.md` ya dice cómo commitear; menos contexto |
| `outputStyle` | `Concise` | respuestas cortas: el director lee mucho |
| `skillOverrides` | `off` en las integradas que el método no usa | menos contexto y ninguna skill que compita con las del vault |
| `disableClaudeAiConnectors` | `true` | Claude Code no carga los conectores de claude.ai (correo, calendario, documentos): ninguno entra sin decisión del director. Para usar uno, ponlo a `false` y deja las denegaciones de lo que sea puerta humana |
| `deniedMcpServers` | servidores vetados | bloquea servidores MCP concretos aunque estén configurados (los del segundo proveedor, entre otros) |
| `crossSessionInbound` | `accept` | entrega a la sesión los mensajes de tus otras sesiones: es el canal por el que el general avisa a los coordinadores |
| `isolatePeerMachines` | `true` | un mensaje a una sesión de otra máquina pide aprobación, también en modo Omitir permisos |

### Denegaciones (`permissions.deny`)
- **Secretos**: `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gh`, claves privadas, el llavero (`security find-*`, `dump-keychain`, `export`).
- **Git local**: `git push`, `git remote add`, `git config --global`. Nada sale de la máquina por git.
- **Red y sistema**: `curl` y `wget` (la red, por las herramientas que se ven y se filtran), `sudo`, `su`, `rm -rf`.
- **Segundo proveedor de IA**: sus CLI y MCP (`agy`, `antigravity`, `nlm`, `notebooklm` y similares). Ver más abajo.
- **Conectores**: enviar, reenviar, borrar, etiquetar o marcar correo y modificar calendario o SharePoint: son puertas humanas. Leer correo y preparar borradores no se deniega; Drive, Calendar y las búsquedas de calendario y SharePoint, sí: el método no los usa y solo ampliarían lo que llega a la sesión.
- **Facturación**: `Workflow`, `ScheduleWakeup` y `ReportFindings` (ver vetos).
- **Datos personales**: el Archivo (`Read`/`Edit` y lectores de shell como `cat`, `pdftotext`, `grep` o `cp` sobre `Documents/Archivo`), el mapa y `config.json` de `~/.local/share/vg-ia/`.

Las denegaciones solo las aplica Claude Code: otra IA en el mismo vault no las ve. Lo que deba pararse y no tenga deny lo para el agente (reglas del `AGENTS.md`).

### Modelo y esfuerzo por rol
| Rol | Modelo y esfuerzo | Cuándo |
|---|---|---|
| Coordinador (sesión) | Opus, `high` | siempre |
| `planificador` | Opus, `high` | trabajo de varios ficheros, forma nueva de trabajar o premisas sin comprobar |
| `ejecutora-mecanica` | Haiku, `high` | cambios literales: sustituir un texto dado, copiar, mover |
| `ejecutora` | Sonnet, `medium` | tanda acotada y bien especificada |
| `ejecutora-dura` | Opus, `medium` | varios ficheros con criterio, bug difícil o tras un fallo verificado de la anterior |
| `revisor` | Opus, `high` | lo arriesgado (seguridad, datos, irreversible) antes de cerrar |
| `probador-ui` | Sonnet, `medium` | probar una interfaz web con Playwright CLI |

Por qué: escalar tras un fallo verificado da casi el resultado del modelo mayor a menor coste; Sonnet en esfuerzos altos rinde menos y cuesta más que Opus en `high`, así que nunca se sube Sonnet por encima de `medium`: si hace falta más, es `ejecutora-dura`. El modelo y el esfuerzo de cada subagente están en su cabecera (`.claude/agents/*.md`).

### Vetos de facturación
- **`/fast`**, vetado (`CLAUDE_CODE_DISABLE_FAST_MODE=1`).
- **Créditos de uso** (pago por encima del plan), desactivados en los ajustes de la cuenta.
- **ultracode**, solo si lo decide el director: ultracode orquesta subagentes con la herramienta `Workflow`, y por eso está denegada (otra vía es `"disableWorkflows": true`). `ScheduleWakeup` (bucles `/loop` que se reprograman solos) y `ReportFindings` también están denegadas: el trabajo lo marca una tarea por sesión.

Por qué: ninguna sesión gasta por encima del plan sin que lo decida el director.

### Cuenta y proveedores
- **Entrenamiento con tus datos, desactivado** en los ajustes de privacidad de la cuenta: el vault lleva datos tuyos y de terceros. Lo que no deba salir de la máquina no se abre en una sesión: leer ya lo envía.
- **Segundo proveedor de IA, apagado.** Es un interruptor del método: `PROVEEDOR_SECUNDARIO_IA=false` en el `AGENTS.md` y sus denegaciones en `settings.json`. Ninguna sesión lanza el CLI de otro proveedor ni le manda contenido. Por qué: cada proveedor más es otra política de datos y otra puerta de salida. Encenderlo es decisión del director: cambiar la regla y quitar sus denegaciones en el mismo commit.
- **Sin credenciales de API** en el entorno ni en `.env`: `arranque.mjs` para la sesión si ve `ANTHROPIC_API_KEY` o `ANTHROPIC_AUTH_TOKEN`. Por qué: con clave se factura por uso de la API, no por la suscripción.

### Git
Repositorio local, sin remoto ni push; un commit por hito, por pathspec, nunca `-A`; sin coautoría de la IA; el hook `pre-commit` corre `orden.mjs --staged`. Por qué: varias sesiones trabajan a la vez en el mismo árbol y cada una commitea solo lo suyo; lo que no sale de la máquina no se filtra; el historial es la bitácora (los `docs/` no llevan relato histórico).

## Sesiones con Herdr
Herdr es un multiplexor de terminal para agentes de programación. El método usa un espacio de trabajo para el vault y una pestaña por coordinador: el general en la raíz y cada área en su carpeta.
```
cd ejemplo/area && claude --dangerously-skip-permissions   # abrir un coordinador a mano
node sistema/relevo.mjs --lanzar                          # relevar la sesión de esta carpeta (lo hace tarea-cerrar)
node sistema/relevo.mjs --nuevo-coordinador ejemplo/area  # el general: crea la pestaña de un área y arranca su sesión
node sistema/relevo.mjs --reiniciar-coordinador ejemplo   # el general: reinicia la sesión de un área sin turno en curso
```
El relevo no se hace si el área tiene cambios sin commit (sale 10 y lo dice). El nombre de la pestaña es la `sesion` del área en `tareas.db`. La primera vez en una máquina, abre `claude` en la raíz y acepta la confianza en la carpeta.

## Otras herramientas del sistema
- **Búsqueda** (`sistema/buscar.mjs`): por palabras (FTS5) y por significado (modelo local `BAAI/bge-m3`, instalado con `--instalar` en `~/.local/share/vg-ia/`), en `docs/`, `scripts/` y `anon/` de cada área y de la raíz; nunca en `fuentes/` ni `privado/`. Índice local en `sistema/indice.local.db` (ignorado). Sin el modelo, busca solo por palabras.
- **Evidencia documental** (`sistema/evidencia.mjs`): conserva documentos descargados de la web con manifiesto de hashes, sellos de tiempo RFC 3161 (ACCV y FreeTSA) y capturas de Wayback; solo cuando lo decide el director.
- **Otras IA**: `.agents/skills` (en la raíz y en las áreas con skills) es un enlace a `.claude/skills`, para herramientas que lean `AGENTS.md`. Arreglo si falta: `mkdir -p .agents && ln -s ../.claude/skills .agents/skills`.

## Licencia
MIT (`LICENSE`).
