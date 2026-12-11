# Vault de coordinadores por área para Claude Code

Una plantilla para llevar tus asuntos (el hogar, los papeles, los equipos, los proyectos) con la ayuda de [Claude Code](https://docs.anthropic.com/en/docs/claude-code), el asistente de programación de Anthropic que trabaja en el terminal. Funciona como un pequeño equipo: tú decides y la IA prepara, investiga, ordena y te avisa. Todo queda en tu ordenador, en una carpeta que también puedes abrir con [Obsidian](https://obsidian.md) para leerla con comodidad.

Viene vacía: sin tareas ni datos, con un coordinador general y un área de ejemplo para que veas cómo es una.

Repositorio: https://github.com/rogerforner/blank-claude-obsidian-vault

## En pocas palabras

- **Tú eres el director.** Decides, lees los resultados y haces lo que solo puede hacer una persona: enviar un correo, pagar, firmar.
- **Cada asunto es un área** (por ejemplo `papeles/seguros` o `proyectos/web`): una carpeta con sus propias reglas. En cada área trabaja un **coordinador**, que es una sesión de Claude Code abierta en esa carpeta.
- **Lo pendiente es una lista de tareas** guardada en `tareas.db`, una pequeña base de datos. Cada sesión hace **una tarea cada vez**: la cierra y sigue con la siguiente. Lo importante queda escrito en la base, no en la memoria de una conversación, así que una sesión puede resumirse o relevarse sin perder nada.
- **La IA no hace nada irreversible sin ti.** Prepara el correo, el trámite o el pago, se para y te avisa.
- **Tus datos personales se protegen** antes de llegar a la IA: los documentos se pasan por un anonimizador local que cambia DNI, IBAN, nombres, teléfonos o direcciones por marcadores como `[DNI-1]` o `[A. B.]`.
- **Todo queda en git**, el sistema de control de versiones: cada cambio se puede ver y deshacer.

## Palabras que vas a ver

| Palabra | Qué significa |
|---|---|
| vault | la carpeta de este repositorio; Obsidian la llama así |
| director | tú, la persona que usa el método |
| área | una carpeta `<espacio>/<área>/` para un asunto, con su `AGENTS.md` (sus reglas) |
| coordinador | la sesión de Claude Code que trabaja en un área; el **general** trabaja en la raíz y mantiene el sistema |
| tarea | una cosa por hacer, con su estado y lo que hay que leer; vive en `tareas.db` |
| relevo | cerrar la sesión y abrir otra limpia en la misma carpeta, solo cuando el contexto se agota o lo pide el director |
| puerta humana | algo que solo haces tú: enviar fuera, pagar, firmar o cualquier cosa sin vuelta atrás |
| skill | una receta con instrucciones (y a veces un script) que Claude Code sigue para un trabajo concreto |
| subagente | un ayudante que el coordinador lanza para una parte del trabajo (planificar, ejecutar, revisar) |
| hook | un script que Claude Code ejecuta solo en momentos fijos (al arrancar, antes o después de usar una herramienta) |
| Archivo | la carpeta, fuera del vault, donde guardas tus documentos originales; la IA no puede leerla |
| marcador | lo que sustituye un dato personal en la copia que ve la IA, como `[DNI-1]` |
| mapa | la tabla local que recuerda qué dato real hay detrás de cada marcador |

## Índice
1. [Qué es el método y por qué](#qué-es-el-método-y-por-qué)
2. [Requisitos](#requisitos)
3. [Arranque desde cero](#arranque-desde-cero)
4. [El día a día](#el-día-a-día)
5. [Estructura de carpetas](#estructura-de-carpetas)
6. [Anonimizar para la IA, paso a paso](#anonimizar-para-la-ia-paso-a-paso)
7. [Configuración recomendada y por qué](#configuración-recomendada-y-por-qué)
8. [Sesiones con Herdr](#sesiones-con-herdr)
9. [Otras herramientas del sistema](#otras-herramientas-del-sistema)
10. [Si algo falla](#si-algo-falla)

## Qué es el método y por qué

**Tareas seguidas en la sesión.** La sesión hace una tarea cada vez (la que devuelve `tareas.mjs siguiente`), la cierra y sigue en la misma sesión con la siguiente, releyéndola con `ver <id>` si el contexto se ha resumido. Por qué: el estado vive en `tareas.db` y en git, no en la conversación, así que relevar por tarea solo añade arranques sin ganar nada.

**Una base de datos en lugar de notas sueltas.** Tareas, notas, decisiones y hechos viven en `tareas.db` (SQLite), guardada en git y con cambios legibles. No hay listas, diarios ni tableros en Markdown: crecen, se contradicen y obligan a leerlos enteros. La base se consulta por partes (`siguiente`, `ver`, `buscar`, `sql`) y cada campo tiene un máximo de caracteres, así que a la IA le llega poco texto.

**Relevo.** Con el contexto agotado o si lo pide el director, `tarea-cerrar` con `--relevo` guarda los cambios en git y lanza `sistema/relevo.mjs`, que abre una sesión nueva en la misma pestaña de Herdr y cierra la vieja. Sin Herdr, el relevo lo haces tú: cierras la sesión y abres otra en la misma carpeta.

**Un coordinador por área.** Cada área tiene su `AGENTS.md` corto, sus permisos y su carpeta, y su coordinador solo trabaja ahí. El coordinador general trabaja en la raíz: mantiene el sistema (`sistema/`, `.claude/`, el `AGENTS.md` común) y crea las áreas. Si un área necesita algo de otra, le deja una tarea (`--area <otra>`); no lo hace por ella.

**Puertas humanas.** Enviar algo fuera (un correo, un registro, un trámite), comprometer dinero, firmar o hacer algo irreversible: el agente lo prepara, se para y te avisa. Por qué: es lo único que git no puede deshacer.

**Planificar y ejecutar por partes.** Para un trabajo no trivial, el coordinador escribe un plan breve en `trabajo/<id>/plan.md`, partido en hitos con su comprobación, y lo ejecuta él mismo hito a hito, con un commit por hito. Solo delega en un subagente cuando compensa: salidas muy largas que no va a releer, trabajo independiente en paralelo (worktrees) o búsquedas en mucho código (`Explore`); para hacer cambios, `ejecutora`, con el modelo que pida la dificultad. Un `revisor` (Opus) hace una sola ronda, solo antes de algo irreversible o de publicar.

**Un script vigila el orden.** `sistema/orden.mjs` comprueba que cada cosa esté en su sitio, que los `AGENTS.md` no pasen de su tamaño, que no haya rutas de tu ordenador ni contraseñas en lo guardado, que `trabajo/<id>/` solo exista mientras su tarea está abierta y que no haya tareas caducadas. Se ejecuta solo antes de cada commit.

**Lo que se hace dos veces se convierte en script.** Lo repetitivo va a `scripts/<nombre>.mjs` del área, con `--ayuda` y `--prueba` (skill `script-nuevo`). Así no se vuelve a razonar: se ejecuta.

## Requisitos

| Qué | Para qué | Obligatorio |
|---|---|---|
| macOS (probado) o Linux | Linux sirve para todo salvo lo marcado «solo macOS» en la anonimización | sí |
| Node 26 o superior | todos los scripts (usan `node:sqlite`; no hace falta `npm install`) | sí |
| git y `sqlite3` | historial, commits y ver los cambios de `tareas.db` | sí |
| Claude Code con una suscripción (no una clave de API) | las sesiones; con clave de API se paga por uso y el arranque se para | sí |
| Obsidian | leer y editar el vault con comodidad | no |
| Herdr | una pestaña por coordinador y relevo automático | no |
| Python 3.12 a 3.14, poppler, `textutil` o pandoc | anonimizar documentos | solo para anonimizar |
| Python 3.12 o 3.13 (o `uv`) | búsqueda por significado (`buscar.mjs --instalar`) | no |

En macOS, casi todo se instala con [Homebrew](https://brew.sh): `brew install node git sqlite poppler`.

## Arranque desde cero

1. **Copia la plantilla** y desconéctala de GitHub. Tu vault es solo tuyo: vive en tu ordenador y no se sube a ningún sitio.
   ```
   git clone https://github.com/rogerforner/blank-claude-obsidian-vault.git mi-vault
   cd mi-vault
   git remote remove origin
   ```
2. **Configura git en esta carpeta** (solo aquí, nunca con `--global`). La primera línea activa el vigilante del orden en cada commit; la segunda hace que los cambios de `tareas.db` se vean como texto.
   ```
   git config core.hooksPath sistema/git-hooks
   git config diff.sqlite.textconv "sh -c 'sqlite3 \"\$1\" \".dump areas tareas eventos decisiones hechos\"' _"
   ```
3. **Comprueba que todo responde.** Cada script tiene `--prueba` (se prueba a sí mismo) y `--ayuda`.
   ```
   node sistema/orden.mjs --todo        # tiene que decir [OK] orden (todo)
   node sistema/tareas.mjs --prueba
   node sistema/tareas.mjs areas        # general y ejemplo/area
   ```
4. **Lee las reglas y ajústalas a ti.** Están en `AGENTS.md` (`CLAUDE.md` es un enlace a él) y los permisos en `.claude/settings.json` (explicados en [Configuración](#configuración-recomendada-y-por-qué)). Lo propio de un área va en el `AGENTS.md` de esa área, no en el de la raíz. Tamaño máximo: 5.000 bytes el de la raíz y 3.000 el de un área.
5. **Abre la primera sesión en la raíz.** Claude Code te preguntará si confías en la carpeta: di que sí (si no, las sesiones que abra el relevo se quedarán paradas en esa pregunta).
   ```
   claude --dangerously-skip-permissions
   ```
   Esta opción hace que la IA no te pida permiso a cada paso; lo que no debe hacer nunca está prohibido en `.claude/settings.json` (ver [Configuración](#configuración-recomendada-y-por-qué)). Sin ella, Claude Code te preguntará antes de casi todo.
   Al arrancar, el hook escribe la fecha, el rol (`coordinador general`), `cuenta OK`, el estado del filtro de privacidad y la tarea siguiente. Si sale una línea `PRIVACIDAD:`, el filtro no está listo: sigue la sección de [anonimización](#anonimizar-para-la-ia-paso-a-paso) o desactiva sus hooks (ver [Si algo falla](#si-algo-falla)).
6. **Crea tus áreas** desde la raíz (con la skill `area-nueva`, pidiéndoselo al coordinador general, o con su script) y quita la de ejemplo cuando ya no te sirva:
   ```
   node .claude/skills/area-nueva/crear.mjs papeles/seguros --descripcion "Seguros: pólizas, coberturas y vencimientos" --sesion seguros
   git rm -r ejemplo/area
   sqlite3 tareas.db "DELETE FROM areas WHERE area = 'ejemplo/area'"
   node sistema/orden.mjs --todo
   git add papeles/seguros tareas.db
   git commit -m "área papeles/seguros: alta; retirada el área de ejemplo" -- papeles/seguros ejemplo/area tareas.db
   ```
   El script crea el `AGENTS.md` del área (a partir de `sistema/plantilla-AGENTS-area.md`), su `CLAUDE.md` y sus permisos (`.claude/settings.json`, copiados de la raíz y con una prohibición para que el área no toque `sistema/`), y la da de alta en `tareas.db`. Después, completa su `AGENTS.md`: qué es, sus reglas propias y con qué otras áreas linda.
7. **Dale la primera tarea:**
   ```
   node sistema/tareas.mjs nueva --area papeles/seguros --titulo "Inventario de pólizas y vencimientos" --siguiente "Anonimizar las pólizas del Archivo y listar coberturas y fechas"
   ```
   y abre su coordinador: `cd papeles/seguros && claude --dangerously-skip-permissions`. Al arrancar, el hook le da la tarea.
8. **Opcional:** la anonimización ([paso a paso](#anonimizar-para-la-ia-paso-a-paso)), la búsqueda por significado (`node sistema/buscar.mjs --instalar`) y Herdr ([sesiones](#sesiones-con-herdr)).

## El día a día

1. **La sesión arranca.** El hook de arranque (`sistema/arranque.mjs`) muestra la tarea que toca en esa carpeta y qué leer para hacerla. La sesión hace solo esa.
2. **Trabaja.** Si no es trivial, usa la skill `tarea-planificar`: plan en `trabajo/<id>/plan.md` y hitos uno tras otro, cada uno con su comprobación, su nota en la tarea y su commit. Si lo que espera de ti se puede comprobar (un fichero, `git ls-remote`), lo comprueba y cierra sin preguntarte.
3. **Si necesita algo de ti** (una decisión o una puerta humana), deja la tarea esperándote (`tareas.mjs cambiar <id> --estado espera_director --quien director`), te avisa y se para.
4. **Cierra** con la skill `tarea-cerrar` (o `node .claude/skills/tarea-cerrar/cerrar.mjs <id> --resultado "…"`): comprueba el orden, cierra la tarea, borra `trabajo/<id>/`, guarda los cambios en git e imprime la siguiente tarea, que se hace en la misma sesión (con `--relevo`, lanza el relevo).

Tú también puedes manejarlo todo desde un terminal, en la raíz o en la carpeta de un área (que se toma como área por defecto):
```
node sistema/tareas.mjs --ayuda                       # todas las órdenes
node sistema/tareas.mjs siguiente                     # lo que toca ahora en esta carpeta
node sistema/tareas.mjs lista --director --notas      # lo que espera al director, con la última nota
node sistema/tareas.mjs lista --area ejemplo/area     # lo abierto de un área
node sistema/tareas.mjs ver 12                        # una tarea, con sus notas
node sistema/tareas.mjs nueva --area ejemplo/area --titulo "…" --contexto "…" --siguiente "…" --leer docs/x.md
node sistema/tareas.mjs cambiar 12 --estado pendiente --quien coordinador
node .claude/skills/proyecto-nuevo/nuevo.mjs <carpeta> --nombre web --descripcion "…"   # proyecto de código fuera del vault, perfil ligero
node sistema/tareas.mjs nueva --titulo "Revisión mensual" --desde 2027-01-01 --caduca 2027-01-08   # periódica: siguiente no la da antes de esa fecha
node sistema/tareas.mjs nota 12 "hito 1: …" --siguiente "…"
node sistema/tareas.mjs cerrar 12 --resultado "…"
node sistema/tareas.mjs decision "…" --porque "…"     # lo decidido
node sistema/tareas.mjs hecho "…" --area todas        # lo sabido (todas: vale para todas las áreas)
node sistema/tareas.mjs decisiones | hechos
node sistema/tareas.mjs buscar "póliza"              # texto en tareas, decisiones y hechos
node sistema/tareas.mjs sql "SELECT id, area, titulo FROM tareas WHERE estado = 'espera_director'"
```
Sin Node: `sqlite3 tareas.db` y SQL normal (tablas `areas`, `tareas`, `eventos`, `decisiones`, `hechos`). Estados de una tarea: `pendiente`, `en_curso`, `bloqueada`, `espera_director`, `hecha`, `descartada`.

Comprobar y buscar:
```
node sistema/orden.mjs                      # el área de esta carpeta (en la raíz, el general)
node sistema/orden.mjs --todo               # todo el vault
node sistema/buscar.mjs "qué cubre el seguro del coche"   # por palabras y por significado; ruta:línea
```

Git, para ver y deshacer:
```
git log --oneline -20                       # qué se ha hecho
git log --oneline -- ejemplo/area           # qué se ha hecho en un área
git diff HEAD~1 -- tareas.db                # qué cambió en la base, legible
git restore --source=<commit> -- <ruta>     # recuperar un fichero como estaba
```
Los commits se hacen nombrando los ficheros (`git add <rutas>` y `git commit -m "…" -- <rutas>`), nunca con `git add -A`: varias sesiones trabajan a la vez en la misma carpeta y cada una guarda solo lo suyo.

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
│   ├── agents/               subagentes: ejecutora, revisor, probador-ui
│   └── skills/               area-nueva, proyecto-nuevo, script-nuevo, tarea-cerrar, tarea-planificar
├── sistema/                  scripts comunes, cada uno con --ayuda y --prueba
│   ├── tareas.mjs            la base: siguiente, lista, ver, nueva, cambiar, cerrar, nota, decision, hecho, buscar, sql, areas
│   ├── orden.mjs             guardián del orden (lo llama el pre-commit)
│   ├── arranque.mjs          hook SessionStart: fecha, rol, cuenta, filtro de privacidad y tarea siguiente
│   ├── relevo.mjs            relevo de sesiones por Herdr
│   ├── buscar.mjs            búsqueda por palabras y por significado en docs/, scripts/ y anon/
│   ├── anon.mjs, anon/       anonimización de originales (Presidio, spaCy y reconocedores propios) y motor residente (anon/servicio.mjs)
│   ├── desanon.mjs           vuelta de lo anonimizado a datos reales, fuera del vault
│   ├── privacidad/           hooks de privacidad (hook.mjs), su lógica (filtro.mjs) y el adaptador del mod (lote.mjs)
│   ├── mod-privacidad/       mod de Claude Code que seudonimiza todo lo que sale hacia el modelo (opcional)
│   ├── instalar-anon.mjs     prepara la anonimización en la máquina
│   ├── evidencia.mjs         conservación de documentos web como evidencia (sellos de tiempo, Wayback)
│   ├── lib.mjs               utilidades comunes (base, rol por carpeta, batería de pruebas)
│   ├── plantilla-AGENTS-area.md
│   ├── plantilla-AGENTS-proyecto.md   AGENTS.md de un proyecto de código (skill proyecto-nuevo)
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

No puede haber nada más: un fichero o carpeta fuera de este esquema hace fallar `orden.mjs` y el commit. Si un área necesita carpetas propias de código o configuración, las declara en su `AGENTS.md` con una línea `Carpetas propias: config/, otra/`. Las carpetas `docs/`, `fuentes/`, `scripts/` y `trabajo/` aparecen con su primer fichero.

## Anonimizar para la IA, paso a paso

Todo lo que lee una sesión de Claude Code se envía a Anthropic para que el modelo lo procese. Por eso, los documentos con datos personales (facturas, contratos, informes médicos) no se le dan tal cual: primero se hace una copia en la que los datos que identifican a alguien se cambian por marcadores. La IA entiende igual el documento (importes, fechas, conceptos), pero no ve el DNI, el IBAN ni el nombre real.

### Cómo funciona

1. Tus **originales** están en el **Archivo**, una carpeta fuera del vault (por defecto `~/Documents/Archivo`), ordenada como quieras y con una bandeja `00 Bandeja/`. Claude Code tiene prohibido leerla.
2. `sistema/anon.mjs` coge un original, lo convierte a texto y busca los datos personales con un **motor de detección**, que funciona por completo en tu ordenador.
3. El motor es [Microsoft Presidio](https://microsoft.github.io/presidio/), una herramienta libre para encontrar datos personales en textos. Presidio se apoya en [spaCy](https://spacy.io), una librería de lenguaje natural con modelos entrenados en español (y, si quieres, en catalán) que reconocen nombres de personas aunque no estén en ninguna lista. A eso se suman reconocedores propios para los datos españoles: DNI/NIE con su letra de control, IBAN, tarjeta sanitaria, NSS, pólizas, teléfonos, direcciones… El código está en `sistema/anon/motor.py`.
4. Con lo que detecta el motor, `anon.mjs` escribe la copia en `<área>/anon/<nombre>.md`, con los datos cambiados por marcadores. No toca importes, fechas, consumos ni nombres de empresas: la IA los necesita para entender el documento.
5. El **mapa** que relaciona cada marcador con su dato real está en `~/.local/share/vg-ia/mapa.db`, fuera del vault y prohibido a la IA. El mismo dato da siempre el mismo marcador.
6. Para la vuelta, `sistema/desanon.mjs` pone los datos reales en un texto con marcadores (una carta que ha redactado la IA, por ejemplo) y lo deja en `00 Bandeja/` del Archivo o en el portapapeles, nunca dentro del vault.
7. Además, unos **hooks de privacidad** (`sistema/privacidad/`) vigilan lo que entra y sale de cada sesión (ver el paso 8).

Qué se sustituye: nombres por iniciales (`[A. B.]`, también en mayúsculas), DNI/NIE válidos (`[DNI-n]`, también partidos, sin el cero o con letras mal leídas por un escáner), tarjeta sanitaria (`[CIP-n]`), NSS, pasaporte, IBAN válido (`[IBAN-n ···1234]`), tarjetas bancarias, pólizas y contratos (`[POL-n ···1234]`), teléfonos, correos y direcciones (`[DIR-n Población]`, también abreviadas, en mayúsculas o rurales).

### 1. Herramientas del sistema
```
brew install poppler          # pdftotext, para leer PDF (en Linux: el paquete poppler-utils)
brew install pandoc           # opcional en macOS (textutil viene de serie); en Linux, para doc, docx, rtf y odt
```
Y un Python 3.12 a 3.14 (`brew install python@3.14` o el del sistema).

### 2. Instalar el motor (una vez por ordenador)
```
node sistema/instalar-anon.mjs --comprobar   # dice qué hay y qué falta; no toca nada
node sistema/instalar-anon.mjs               # lo instala
```
Hace esto, y si lo repites solo hace lo que falte: crea `~/.local/share/vg-ia/` (solo accesible para tu usuario); crea ahí un entorno de Python (`venv`) con Presidio (`presidio-analyzer`, `presidio-anonymizer`), `spacy` y `phonenumbers`; descarga el modelo de español de spaCy `es_core_news_lg` (`--modelo es_core_news_md` ocupa menos y acierta menos) y, si lo pides con `--modelo-ca ca_core_news_lg` (o `ca_core_news_md`), el de catalán; escribe un `config.json` de ejemplo si no hay ninguno; y comprueba `pdftotext`, `textutil` o pandoc, `brctl` y el Archivo. A mano sería:
```
mkdir -p ~/.local/share/vg-ia && chmod 700 ~/.local/share/vg-ia
python3.14 -m venv ~/.local/share/vg-ia/venv
~/.local/share/vg-ia/venv/bin/pip install presidio-analyzer presidio-anonymizer spacy phonenumbers
~/.local/share/vg-ia/venv/bin/python -m spacy download es_core_news_lg
~/.local/share/vg-ia/venv/bin/python -m spacy download ca_core_news_lg   # opcional: catalán
```
Catalán: si tus papeles llegan en catalán (o en los dos idiomas), instala `ca_core_news_lg`. El motor lo usa junto al español si está (si no, prueba `ca_core_news_md`; `VG_ANON_MODELO_CA=ninguno` lo apaga); sin él, `anon.mjs` avisa en cada documento y algún nombre en catalán podría escaparse. Su licencia es GPL 3.0: se descarga en tu ordenador y no se incluye en la plantilla.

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
- `archivo`: dónde está el Archivo. Si lo cambias, cambia también todas las prohibiciones `Documents/Archivo` de `.claude/settings.json` (y las de cada área), o la IA podrá leer los originales.
- `polizas`: patrones extra de pólizas, contratos o números de cliente (expresiones regulares de Python; si tienen un grupo, solo se sustituye el grupo).
- `personas`: nombres que se sustituyen siempre, aunque el motor no los reconozca (por ejemplo, los que más se repiten en tus papeles).
- `conservar`: palabras que no se tocan aunque parezcan un nombre (empresas, marcas, lugares). Amplía la lista `NO_SON_PERSONAS` de `sistema/privacidad/filtro.mjs`, que ya trae productos y términos técnicos que el reconocedor de nombres toma por personas (Claude Code, Playwright CLI…): lo que esté en una de las dos no se sustituye como persona, aunque ya esté en el mapa. Añade aquí lo tuyo en vez de editar el filtro.
- `ner` (opcional): alcance del filtro de nombres en tiempo real (ver [paso 8](#8-hooks-de-privacidad)). `{"activo": false}` lo apaga; `"extensiones"` amplía los ficheros que mira.

Este fichero lleva datos reales: no lo copies al vault ni se lo enseñes a la IA (lo tiene prohibido).

### 4. Preparar el Archivo
```
mkdir -p ~/Documents/Archivo/"00 Bandeja"
```
Ordénalo por temas (por ejemplo `01 Hogar/`, `02 Banco/`, `03 Salud/`), con un `README.md` que diga qué va en cada uno. El nombre y la carpeta de un original aparecen en la cabecera de su copia: no pongas datos personales en ellos (si llevan un DNI, un IBAN o un teléfono, `anon.mjs` se niega a copiarlo).

### 5. Comprobar
```
node sistema/anon.mjs --prueba                  # prueba con documentos inventados (necesita el motor instalado)
node sistema/desanon.mjs --prueba
node sistema/privacidad/filtro.mjs --canario    # "filtro OK": sustituye un IBAN y un DNI inventados en memoria
node sistema/privacidad/filtro.mjs --prueba
node sistema/privacidad/hook.mjs --prueba       # falla cerrado si el filtro no carga
```
Cada prueba admite `--rojo`, que le da la vuelta a las comprobaciones y tiene que salir con 3: así se ve que la prueba sabe fallar.

### 6. Primer uso
Desde la carpeta del área donde va la copia:
```
cd ejemplo/area
node ../../sistema/anon.mjs --archivo "01 Hogar/factura-luz.pdf"     # -> anon/factura-luz.md
node ../../sistema/anon.mjs --archivo "<ruta>" --area <otra área>   # a otra área
node ../../sistema/anon.mjs <fichero> --salida anon/x.md             # un fichero cualquiera
```
La copia empieza con `origen: Archivo/<ruta>` y la fecha. El informe dice cuántas sustituciones hizo de cada tipo y si, después de sustituir, queda algún resto: si encuentra un DNI/NIE, un IBAN, una tarjeta, un teléfono o un correo sin cambiar, sale con 1 y no escribe la copia. Si el original está en iCloud y no descargado, lo descarga con `brctl` y espera (solo macOS).

### 7. Vuelta a datos reales
```
node sistema/desanon.mjs ejemplo/area/anon/respuesta.md                 # -> Archivo/00 Bandeja/respuesta.md
node sistema/desanon.mjs ejemplo/area/anon/respuesta.md --portapapeles  # o al portapapeles (pbcopy, solo macOS)
```

### 8. Hooks de privacidad
Están en el `.claude/settings.json` de la raíz y de cada área, todos con `onFailure: "block"` (si fallan, bloquean en lugar de dejar pasar). `hook.mjs` es la entrada (solo usa Node, para poder bloquear aunque falle lo demás) y `filtro.mjs` hace el trabajo:
- **PostToolUse** (todas las herramientas, también las de MCP): cambia en la salida DNI/NIE, IBAN, tarjeta, NSS, CIP, pólizas de `config.json` y todo dato real ya conocido del mapa por su marcador, con la misma forma de la salida.
- **UserPromptSubmit**: si tu mensaje lleva un DNI/NIE, IBAN, tarjeta, NSS o CIP real, lo retiene y dice qué marcador escribir (un hook no puede reescribir el mensaje).
- **PreToolUse** (`Edit|Write|Bash|Monitor|mcp__.*`): deniega si la IA usa un marcador que no existe en el mapa (uno inventado); rehidrata solo cuando Write o Edit escriben en `00 Bandeja/` del Archivo. `sistema/` queda exento (sus pruebas llevan marcadores de ejemplo).
- **MessageDisplay**: rehidrata los marcadores solo en tu pantalla; no toca el historial ni lo que ve el modelo, que sigue recibiendo marcadores.
- **SessionStart**: `arranque.mjs` dice `filtro OK` o una línea `PRIVACIDAD:` si el filtro falla o faltan los hooks.

**Nombres, teléfonos y direcciones nuevos** (los que aún no están en el mapa): el PostToolUse los busca con el motor de anon residente, solo en el alcance de `ner` de `config.json` (por defecto, el correo de Gmail y Microsoft 365 y el `Read` de documentos `.txt`, `.eml`, `.csv`, `.html`…; nunca código ni Bash). El motor carga una vez (unos 6 s y unos 2 GB de RAM) y escucha en un socket solo de tu usuario (`~/.local/share/vg-ia/presidio.sock`). En ese alcance, si no responde, la salida se retiene. Solo macOS (agente de launchd):
```
node sistema/anon/servicio.mjs --instalar    # arranca con la sesión y se relanza si cae
node sistema/anon/servicio.mjs --estado      # «servicio OK (modelo, pid, RAM)» o «servicio KO: motivo»
node sistema/anon/servicio.mjs --desinstalar
```
Sin el servicio, el canario del filtro sale KO y el arranque muestra `PRIVACIDAD:`. Si no lo quieres (o no usas macOS), apágalo con `"ner": {"activo": false}` en `config.json`.

Si el filtro falla, el hook falla cerrado: sustituye la salida por un aviso con la misma forma. Para desactivarlo en una avería, quita `UserPromptSubmit`, `PreToolUse`, `PostToolUse` y `MessageDisplay` de los `hooks` de cada `.claude/settings.json` (o vuelve a una versión anterior con `git restore`).

### 9. Mod de privacidad (opcional)
Los hooks ven las salidas de las herramientas, pero no todo lo que sale hacia el modelo. El mod (`sistema/mod-privacidad/`, un plugin de Claude Code) sustituye en memoria los datos personales por marcadores en todo lo que se envía: tu mensaje, ficheros con @, `CLAUDE.md`, skills, resultados de herramientas, subagentes y compactación. Usa el mismo filtro, el mismo mapa y los mismos marcadores que `anon.mjs` (a través de `sistema/privacidad/lote.mjs`). Con el mod activo, el hook de tu mensaje ya no lo retiene: sale reescrito con marcadores.
```
node sistema/mod-privacidad/instalar.mjs --instalar [--binarios dejar|retener]   # para todas tus sesiones de Claude Code
node sistema/mod-privacidad/instalar.mjs --estado
node sistema/mod-privacidad/instalar.mjs --desinstalar
claude --plugin-dir sistema/mod-privacidad                                     # probarlo sin instalarlo
```
`--instalar` enlaza `~/.local/share/vg-ia/lote.mjs` al filtro, da de alta el catálogo local y el plugin a nivel de usuario (terminal, Desktop y VS Code) y escribe `VG_MOD_BINARIOS` en `~/.claude/settings.json`: `dejar` (por defecto) envía imágenes y PDF tal cual; `retener` los retiene y la IA deja de verlos. Tras cambiar el mod, repite `--instalar` y reinicia las sesiones abiertas. Los nombres que escribes en el mensaje no se tapan (el mod usa el filtro sin el servicio de nombres).

### Qué protege y qué no
Protege:
- los documentos que pasan por `anon.mjs`: la IA trabaja con la copia anonimizada, nunca con el original;
- los identificadores críticos (DNI/NIE, IBAN, tarjeta, NSS, CIP, pólizas) y todo lo ya conocido del mapa en lo que devuelve cualquier herramienta, y en tus mensajes (los retiene);
- la lectura del Archivo, del mapa y de `config.json` por Claude Code (denegaciones).

No protege:
- lo que el reconocedor no ve: un nombre raro o en un formato inesperado puede pasar; revisa las primeras copias y añádelo a `personas`;
- lo que no son identificadores: el contexto (una dirección deducible, un cargo, una situación) puede delatar a alguien;
- sin el mod, lo que escribes en el prompt salvo los identificadores críticos; las imágenes y lo que llega por conectores o navegador sin pasar por una herramienta filtrada;
- otras IA u otras herramientas: las denegaciones y los hooks solo los aplica Claude Code;
- lo ya enviado: leer un fichero ya lo manda al proveedor;
- un hook que pase de su tiempo (15 s) no se puede cerrar, y cada llamada suma unos 100 ms de arranque de Node.

Solo macOS: `textutil` (en Linux, pandoc), `brctl` y la descarga de originales de iCloud, `pbcopy` (`desanon.mjs --portapapeles`), las rutas de Homebrew `/opt/homebrew/bin` y la prohibición de `~/Library/Mobile Documents/com~apple~CloudDocs/Documents/Archivo`.

## Configuración recomendada y por qué

Claude Code lee sus ajustes de `.claude/settings.json`: qué puede hacer, qué tiene prohibido, qué modelo usa y qué hooks ejecuta. Esta sección explica cada ajuste de la plantilla. Lo más importante son las prohibiciones (`permissions.deny`): se aplican siempre, también cuando la IA trabaja sin pedirte permiso.

### `.claude/settings.json` y perfiles
Hay un perfil por carpeta: el de la raíz (coordinador general) y uno en cada área, que crea `area-nueva` copiando el de la raíz, con los hooks apuntando a `../../sistema/` y un deny más, `Edit(//**/sistema/**)`, para que un área no toque el núcleo común. Un área puede añadir sus denegaciones (las órdenes de escritura de un equipo de solo lectura, por ejemplo). Los ajustes de cada máquina van en `settings.local.json`, ignorado por git. Las variables `env` del `settings.json` del proyecto se aplican cuando has aceptado la confianza en la carpeta.

| Ajuste | Valor | Por qué |
|---|---|---|
| `permissions.defaultMode` | `bypassPermissions` | autonomía: el agente no para a pedir permiso; la barrera son las denegaciones (se aplican en todos los modos), los hooks y las puertas humanas del `AGENTS.md`. Desde el `settings.json` del proyecto este modo no surte efecto: arranca con `claude --dangerously-skip-permissions` (lo hace el relevo) o ponlo en `~/.claude/settings.json` |
| `permissions.deny` | ver abajo | lo que no debe pasar nunca, ni en modo Omitir permisos |
| `hooks` | arranque y privacidad | rol y tarea al abrir; filtro de datos personales |
| `model`, `effortLevel` y `modelSettings` | `opus`, `medium` | el coordinador decide, planifica y ejecuta: Opus en `medium` rinde bien a menos coste; `high` solo para planificar o diagnosticar. El esfuerzo de `modelSettings.<modelo>` manda sobre el general para ese modelo |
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
- **Conectores**: enviar, reenviar, etiquetar o marcar correo y modificar calendario o SharePoint: son puertas humanas. Borrar (correo, eventos, etiquetas, ficheros de SharePoint) no se deniega: pide tu confirmación (`permissions.ask`). Leer correo y preparar borradores no se deniega; Drive, Calendar y las búsquedas de calendario y SharePoint, sí: el método no los usa y solo ampliarían lo que llega a la sesión.
- **Facturación**: `Workflow`, `ScheduleWakeup` y `ReportFindings` (ver vetos).
- **Datos personales**: el Archivo (`Read`/`Edit` y lectores de shell como `cat`, `pdftotext`, `grep` o `cp` sobre `Documents/Archivo`), el mapa y `config.json` de `~/.local/share/vg-ia/`.

Las denegaciones solo las aplica Claude Code: otra IA en el mismo vault no las ve. Lo que deba pararse y no tenga deny lo para el agente (reglas del `AGENTS.md`).

### Modelo y esfuerzo por rol
| Rol | Modelo y esfuerzo | Cuándo |
|---|---|---|
| Coordinador (sesión) | Opus, `medium` (`high` para planificar o diagnosticar) | siempre; planifica y ejecuta él mismo |
| `ejecutora` | Sonnet, `medium` por defecto; el coordinador elige al lanzarla: Haiku si es literal, Opus si pide criterio o ya falló | un encargo acotado fuera de su contexto (largo o en paralelo, en un worktree) |
| `revisor` | Opus, `high` | lo arriesgado (seguridad, datos, irreversible) antes de cerrar |
| `probador-ui` | Sonnet, `medium` | probar una interfaz web con Playwright CLI |

Por qué: un solo subagente de cambios con el modelo elegido por encargo evita mantener una escalera de agentes; Sonnet en esfuerzos altos rinde menos y cuesta más que Opus, así que si hace falta más, se lanza `ejecutora` con Opus. El modelo y el esfuerzo de cada subagente están en su cabecera (`.claude/agents/*.md`).

### Vetos de facturación
- **`/fast`**, vetado (`CLAUDE_CODE_DISABLE_FAST_MODE=1`).
- **Créditos de uso** (pago por encima del plan), desactivados en los ajustes de la cuenta.
- **ultracode**, solo si lo decide el director: ultracode orquesta subagentes con la herramienta `Workflow`, y por eso está denegada (otra vía es `"disableWorkflows": true`). `ScheduleWakeup` (bucles `/loop` que se reprograman solos) y `ReportFindings` también están denegadas: el trabajo lo marca la lista de tareas.

Por qué: ninguna sesión gasta por encima del plan sin que lo decida el director.

### Cuenta y proveedores
- **Entrenamiento con tus datos, desactivado** en los ajustes de privacidad de la cuenta: el vault lleva datos tuyos y de terceros. Lo que no deba salir de la máquina no se abre en una sesión: leer ya lo envía.
- **Segundo proveedor de IA, apagado.** Es un interruptor del método: `PROVEEDOR_SECUNDARIO_IA=false` en el `AGENTS.md` y sus denegaciones en `settings.json`. Ninguna sesión lanza el CLI de otro proveedor ni le manda contenido. Por qué: cada proveedor más es otra política de datos y otra puerta de salida. Encenderlo es decisión del director: cambiar la regla y quitar sus denegaciones en el mismo commit.
- **Sin credenciales de API** en el entorno ni en `.env`: `arranque.mjs` para la sesión si ve `ANTHROPIC_API_KEY` o `ANTHROPIC_AUTH_TOKEN`. Por qué: con clave se factura por uso de la API, no por la suscripción.

### Git
Repositorio local, sin remoto ni push; un commit por hito, por pathspec, nunca `-A`; sin coautoría de la IA; el hook `pre-commit` corre `orden.mjs --staged`. Por qué: varias sesiones trabajan a la vez en el mismo árbol y cada una commitea solo lo suyo; lo que no sale de la máquina no se filtra; el historial es la bitácora (los `docs/` no llevan relato histórico).

## Sesiones con Herdr
Herdr es un multiplexor de terminal para agentes de IA: un programa que reúne varias sesiones en pestañas. El método usa un espacio de trabajo para el vault y una pestaña por coordinador: el general en la raíz y cada área en su carpeta. No es obligatorio; sin él, abres y cierras las sesiones a mano.
```
cd ejemplo/area && claude --dangerously-skip-permissions   # abrir un coordinador a mano
node sistema/relevo.mjs --lanzar                          # relevar la sesión de esta carpeta (lo hace tarea-cerrar --relevo)
node sistema/relevo.mjs --nuevo-coordinador ejemplo/area  # el general: crea la pestaña de un área y arranca su sesión
node sistema/relevo.mjs --reiniciar-coordinador ejemplo   # el general: reinicia la sesión de un área que no esté trabajando
```
El relevo no se hace si el área tiene cambios sin guardar en git (sale con 10 y lo dice). El nombre de la pestaña es la `sesion` del área en `tareas.db`. La primera vez en un ordenador, abre `claude` en la raíz y acepta la confianza en la carpeta.

## Otras herramientas del sistema
- **Búsqueda** (`sistema/buscar.mjs`): busca por palabras (FTS5 de SQLite) y por significado (con el modelo local `BAAI/bge-m3`, que se instala con `--instalar` en `~/.local/share/vg-ia/`) en `docs/`, `scripts/` y `anon/` de cada área y de la raíz; nunca en `fuentes/` ni `privado/`. El índice es local (`sistema/indice.local.db`, fuera de git). Sin el modelo, busca solo por palabras.
- **Evidencia documental** (`sistema/evidencia.mjs`): guarda documentos descargados de la web como prueba, con huellas (hashes), sellos de tiempo RFC 3161 (ACCV y FreeTSA) y capturas en Wayback Machine. Solo cuando lo decides tú.
- **Otras IA**: `.agents/skills` (en la raíz y en las áreas con skills) es un enlace a `.claude/skills`, para herramientas que lean `AGENTS.md`. Si falta: `mkdir -p .agents && ln -s ../.claude/skills .agents/skills`.

## Si algo falla
- **El commit falla con un error de `orden.mjs`**: hay algo fuera de sitio. `node sistema/orden.mjs --todo` dice qué y dónde.
- **Al arrancar sale `PRIVACIDAD:`**: el filtro de privacidad no carga. Comprueba la instalación (`node sistema/instalar-anon.mjs --comprobar` y `node sistema/privacidad/filtro.mjs --canario`) o desactiva sus hooks como se explica en el [paso 8](#8-hooks-de-privacidad).
- **El arranque se para hablando de una clave**: hay `ANTHROPIC_API_KEY` o `ANTHROPIC_AUTH_TOKEN` en el entorno. Quítala: el método funciona con la suscripción.
- **El relevo no abre la sesión nueva**: sin Herdr, ábrela tú (`claude --dangerously-skip-permissions` en la misma carpeta). Con Herdr, mira si el área tiene cambios sin guardar (`git status`).
- **Quieres deshacer algo**: `git log` para encontrar el commit y `git restore --source=<commit> -- <ruta>` para recuperar el fichero.

## Licencia
MIT (`LICENSE`).
