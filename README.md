# Vault de coordinadores por área para Claude Code

Una plantilla para llevar tus asuntos (el hogar, los papeles, los equipos, los proyectos) con la ayuda de [Claude Code](https://docs.anthropic.com/en/docs/claude-code), el asistente de Anthropic que trabaja en el terminal. Funciona como un pequeño equipo: tú decides y la IA prepara, investiga, ordena y te avisa. Todo queda en tu ordenador, en una carpeta que también puedes abrir con [Obsidian](https://obsidian.md) para leerla con comodidad.

Viene vacía: sin tareas ni datos, con un coordinador general y un área de ejemplo para que veas cómo es una.

Repositorio: https://github.com/rogerforner/blank-claude-obsidian-vault

## Índice
1. [En pocas palabras](#en-pocas-palabras)
2. [Palabras que vas a ver](#palabras-que-vas-a-ver)
3. [Qué necesitas](#qué-necesitas)
4. [Instalación paso a paso](#instalación-paso-a-paso)
5. [El día a día](#el-día-a-día)
6. [Cómo funciona el método y por qué](#cómo-funciona-el-método-y-por-qué)
7. [Estructura de carpetas](#estructura-de-carpetas)
8. [Privacidad: seudonimizar para la IA](#privacidad-seudonimizar-para-la-ia)
9. [Sesiones con Herdr (opcional)](#sesiones-con-herdr-opcional)
10. [Configuración: cada ajuste y por qué](#configuración-cada-ajuste-y-por-qué)
11. [Otras herramientas](#otras-herramientas)
12. [Si algo falla](#si-algo-falla)

## En pocas palabras

- **Tú eres el director.** Decides, lees los resultados y haces lo que solo puede hacer una persona: enviar un correo, pagar, firmar.
- **Cada asunto es un área** (por ejemplo `papeles/seguros` o `proyectos/web`): una carpeta con sus propias reglas. En cada área trabaja un **coordinador**, que es una sesión de Claude Code abierta en esa carpeta.
- **Lo pendiente es una lista de tareas** guardada en `tareas.db`, una pequeña base de datos. La sesión hace las tareas de una en una: termina una, la cierra y sigue con la siguiente. Como todo queda escrito en la base, nada depende de que la IA «se acuerde».
- **La IA no hace nada irreversible sin ti.** Prepara el correo, el trámite o el pago, se para y te avisa.
- **Tus datos personales se protegen** antes de llegar a la IA: los documentos pasan por un seudonimizador que funciona en tu ordenador y cambia DNI, IBAN, nombres, teléfonos o direcciones por marcadores como `[DNI-1]` o `[A. B.]`.
- **Todo queda en git**, el sistema de control de versiones: cada cambio se puede ver y deshacer.

## Palabras que vas a ver

| Palabra | Qué significa |
|---|---|
| vault | la carpeta de este repositorio; Obsidian llama así a sus carpetas |
| director | tú, la persona que usa el método |
| área | una carpeta `<espacio>/<área>/` para un asunto, con su `AGENTS.md` (sus reglas) |
| coordinador | la sesión de Claude Code que trabaja en un área. El **coordinador general** trabaja en la raíz del vault: mantiene el sistema y crea las áreas |
| tarea | una cosa por hacer, con su estado y lo que hay que leer para hacerla; vive en `tareas.db` |
| puerta humana | algo que solo haces tú: enviar fuera, pagar, firmar o cualquier cosa sin vuelta atrás |
| relevo | cerrar una sesión y abrir otra limpia en la misma carpeta; solo hace falta cuando la conversación se ha hecho demasiado larga o tú lo pides |
| skill | una receta con instrucciones (y a veces un script) que Claude Code sigue para un trabajo concreto |
| subagente | un ayudante que el coordinador lanza para una parte del trabajo (hacer un encargo, revisar, probar una web) |
| hook | un script que Claude Code ejecuta solo en momentos fijos (al arrancar, antes o después de usar una herramienta) |
| Archivo | la carpeta, fuera del vault, donde guardas tus documentos originales; la IA no puede leerla |
| marcador | lo que sustituye un dato personal en la copia que ve la IA, como `[DNI-1]` |
| mapa | la tabla, guardada solo en tu ordenador, que recuerda qué dato real hay detrás de cada marcador |
| seudonimizar | cambiar los datos que identifican a alguien por marcadores; como el mapa permite deshacerlo, no es anonimizar |

## Qué necesitas

| Qué | Para qué | ¿Obligatorio? |
|---|---|---|
| macOS (probado) o Linux | Linux sirve para todo salvo lo marcado «solo macOS» en la privacidad | sí |
| Node 26 o superior | todos los scripts (usan `node:sqlite`; no hace falta `npm install`) | sí |
| git y `sqlite3` | historial, commits y ver los cambios de `tareas.db` | sí |
| Claude Code con una suscripción (no una clave de API) | las sesiones; con clave de API se paga por uso y el arranque se para | sí |
| Obsidian | leer y editar el vault con comodidad | no |
| Herdr | una pestaña por coordinador y relevo automático | no |
| Python 3.12 a 3.14, poppler y `textutil` o pandoc | seudonimizar documentos | solo para seudonimizar |
| Python 3.12 o 3.13 (o `uv`) | búsqueda por significado (`buscar.mjs --instalar`) | no |

En macOS, casi todo se instala con [Homebrew](https://brew.sh): `brew install node git sqlite poppler`.

## Instalación paso a paso

Los comandos se escriben en un terminal. Donde no se diga otra cosa, dentro de la carpeta del vault.

**1. Copia la plantilla y desconéctala de GitHub.** Tu vault es solo tuyo: vive en tu ordenador y no se sube a ningún sitio.
```
git clone https://github.com/rogerforner/blank-claude-obsidian-vault.git mi-vault
cd mi-vault
git remote remove origin
```

**2. Configura git en esta carpeta** (solo aquí, nunca con `--global`). La primera línea hace que cada commit pase por el vigilante del orden; la segunda, que los cambios de `tareas.db` se vean como texto.
```
git config core.hooksPath sistema/git-hooks
git config diff.sqlite.textconv "sh -c 'sqlite3 \"\$1\" \".dump areas tareas eventos decisiones hechos\"' _"
```

**3. Comprueba que todo responde.** Cada script admite `--prueba` (se prueba a sí mismo) y `--ayuda` (explica cómo usarlo).
```
node sistema/orden.mjs --todo        # tiene que decir [OK] orden (todo)
node sistema/tareas.mjs --prueba
node sistema/tareas.mjs areas        # tiene que listar general y ejemplo/area
```

**4. Lee las reglas y ajústalas a ti.** Las reglas comunes están en `AGENTS.md` (`CLAUDE.md` es un enlace a él, porque Claude Code lee ese nombre) y los permisos en `.claude/settings.json`, explicados en [Configuración](#configuración-cada-ajuste-y-por-qué). Lo que solo vale para un área va en el `AGENTS.md` de esa área, no en el de la raíz. Tamaño máximo: 5.000 bytes el de la raíz y 3.000 el de un área (el vigilante del orden lo comprueba).

**5. Abre la primera sesión, en la raíz.**
```
claude --dangerously-skip-permissions
```
- Claude Code te preguntará si confías en la carpeta: di que sí. Si no, las sesiones que abra el relevo se quedarán paradas en esa pregunta.
- La opción `--dangerously-skip-permissions` hace que la IA no te pida permiso a cada paso. Es segura aquí porque lo que no debe hacer nunca está prohibido en `.claude/settings.json` y esas prohibiciones se aplican igual. Sin ella, Claude Code te preguntará antes de casi todo.
- Al arrancar verás la fecha, el rol (`coordinador general`), `cuenta OK`, el estado del filtro de privacidad y la tarea siguiente. Si sale una línea `PRIVACIDAD:`, el filtro aún no está instalado: instálalo siguiendo [Privacidad](#privacidad-seudonimizar-para-la-ia) o desactívalo de momento (ver [Si algo falla](#si-algo-falla)).

**6. Crea tu primera área.** Desde la raíz, pídeselo al coordinador general (usa la skill `area-nueva`) o hazlo tú con su script:
```
node .claude/skills/area-nueva/crear.mjs papeles/seguros --descripcion "Seguros: pólizas, coberturas y vencimientos" --sesion seguros
```
El script crea la carpeta con su `AGENTS.md` (a partir de `sistema/plantilla-AGENTS-area.md`), su `CLAUDE.md` y sus permisos (`.claude/settings.json`, copiados de la raíz y con una prohibición más para que el área no toque `sistema/`), y la da de alta en `tareas.db`. Después, completa su `AGENTS.md`: qué es, sus reglas propias y con qué otras áreas linda.

**7. Quita el área de ejemplo** cuando ya no te sirva, y guarda los cambios en git:
```
git rm -r ejemplo/area
sqlite3 tareas.db "DELETE FROM areas WHERE area = 'ejemplo/area'"
node sistema/orden.mjs --todo
git add papeles/seguros tareas.db
git commit -m "área papeles/seguros: alta; retirada el área de ejemplo" -- papeles/seguros ejemplo/area tareas.db
```

**8. Dale la primera tarea y abre su coordinador:**
```
node sistema/tareas.mjs nueva --area papeles/seguros --titulo "Inventario de pólizas y vencimientos" --siguiente "Seudonimizar las pólizas del Archivo y listar coberturas y fechas"
cd papeles/seguros && claude --dangerously-skip-permissions
```
Al arrancar, la sesión recibe la tarea y se pone con ella.

**9. Lo opcional**, cuando lo necesites: la [seudonimización](#privacidad-seudonimizar-para-la-ia), la búsqueda por significado (`node sistema/buscar.mjs --instalar`) y [Herdr](#sesiones-con-herdr-opcional).

## El día a día

### Qué hace cada sesión
1. **Arranca.** El hook de arranque (`sistema/arranque.mjs`) le da la tarea que toca en esa carpeta y qué leer para hacerla.
2. **Trabaja en esa tarea.** Si no es trivial, usa la skill `tarea-planificar`: un plan breve en `trabajo/<id>/plan.md` y hitos uno tras otro, cada uno con su comprobación, su nota en la tarea y su commit. Antes de dar algo por pendiente, mira la fuente (el fichero, el correo, git): si ya está hecho, cierra la tarea sin preguntarte.
3. **Si necesita algo de ti** (una decisión o una puerta humana), deja en la tarea las opciones y su recomendación, la marca como «espera al director», te avisa y sigue con la siguiente tarea.
4. **Cierra la tarea** con la skill `tarea-cerrar`: comprueba el orden, cierra la tarea, borra `trabajo/<id>/`, guarda los cambios en git y muestra la siguiente tarea, que hace en la misma sesión.
5. **Cuando no queda nada que pueda hacer**, te da un informe corto y se para.

### Qué haces tú
- **Mirar lo que te espera:** `node sistema/tareas.mjs lista --director --notas` (o pregúntaselo a la sesión).
- **Responder:** dile a la sesión tu decisión o el dato que falta; ella lo apunta en la tarea al momento y sigue.
- **Las puertas humanas:** la sesión te deja preparado el correo, el trámite o el pago; tú lo envías, pagas o firmas.
- **Pedir cosas nuevas:** díselo a la sesión del área o al coordinador general; se convierte en una tarea.

### Órdenes útiles
También puedes manejarlo todo desde un terminal, en la raíz o en la carpeta de un área (que se toma como área por defecto). `node sistema/tareas.mjs --ayuda` las explica todas.

Ver:
```
node sistema/tareas.mjs siguiente                     # lo que toca ahora en esta carpeta
node sistema/tareas.mjs lista --notas                 # lo abierto, con la última nota de cada tarea
node sistema/tareas.mjs lista --area ejemplo/area     # lo abierto de un área
node sistema/tareas.mjs ver 12                        # una tarea, con sus notas
```

Crear y cambiar tareas:
```
node sistema/tareas.mjs nueva --area ejemplo/area --titulo "…" --contexto "…" --siguiente "…" --leer docs/x.md
node sistema/tareas.mjs nueva --titulo "Revisión mensual" --desde 2027-01-01 --caduca 2027-01-08   # no aparece antes de esa fecha
node sistema/tareas.mjs nota 12 "hito 1: …" --siguiente "…"
node sistema/tareas.mjs cambiar 12 --estado pendiente --quien coordinador
node sistema/tareas.mjs cerrar 12 --resultado "…"
```
Estados de una tarea: `pendiente`, `en_curso`, `bloqueada`, `espera_director`, `hecha`, `descartada`.

Lo decidido y lo sabido:
```
node sistema/tareas.mjs decision "…" --porque "…"     # una decisión, con su motivo
node sistema/tareas.mjs hecho "…" --area todas        # un hecho (todas: vale para todas las áreas)
node sistema/tareas.mjs decisiones                    # las decisiones vigentes (o: hechos)
```

Buscar y comprobar:
```
node sistema/tareas.mjs buscar "póliza"               # texto en tareas, decisiones y hechos
node sistema/tareas.mjs sql "SELECT id, area, titulo FROM tareas WHERE estado = 'espera_director'"
node sistema/buscar.mjs "qué cubre el seguro del coche"   # en los documentos, por palabras y por significado
node sistema/orden.mjs                                # el orden del área de esta carpeta (en la raíz, el general)
node sistema/orden.mjs --todo                         # el orden de todo el vault
```
Sin Node también puedes abrir la base con `sqlite3 tareas.db` y consultarla con SQL normal (tablas `areas`, `tareas`, `eventos`, `decisiones`, `hechos`).

Un proyecto de código (una web, una app) no va dentro del vault: la skill `proyecto-nuevo` lo prepara en su propia carpeta, con un perfil más ligero. Su `AGENTS.md` incluye una norma criptográfica para el código que cifre, firme o use TLS: algoritmos actuales, híbridos con los postcuánticos (ML-KEM, ML-DSA) y todo en un único módulo para poder cambiarlos.
```
node .claude/skills/proyecto-nuevo/nuevo.mjs <carpeta> --nombre web --descripcion "…"
```

### Ver y deshacer con git
```
git log --oneline -20                       # qué se ha hecho
git log --oneline -- ejemplo/area           # qué se ha hecho en un área
git diff HEAD~1 -- tareas.db                # qué cambió en la base, legible
git restore --source=<commit> -- <ruta>     # recuperar un fichero como estaba
```
Los commits se hacen nombrando los ficheros (`git add <rutas>` y `git commit -m "…" -- <rutas>`), nunca con `git add -A`: varias sesiones trabajan a la vez en el mismo vault y cada una guarda solo lo suyo.

## Cómo funciona el método y por qué

**Una base de datos en lugar de notas sueltas.** Tareas, notas, decisiones y hechos viven en `tareas.db` (SQLite), guardada en git y con cambios legibles. No hay listas, diarios ni tableros en Markdown: crecen, se contradicen y obligan a leerlos enteros. La base se consulta por partes (`siguiente`, `ver`, `buscar`, `sql`) y cada campo tiene un máximo de caracteres, así que a la IA le llega poco texto.

**Tareas seguidas en la misma sesión.** La sesión hace una tarea cada vez (la que devuelve `tareas.mjs siguiente`), la cierra y sigue con la siguiente. Si la conversación se resume para hacer sitio, relee la tarea con `ver <id>`. Por qué: lo importante está en `tareas.db` y en git, no en la conversación, así que abrir una sesión nueva por cada tarea solo añadiría arranques.

**Relevo, solo cuando hace falta.** Si la conversación se ha hecho demasiado larga, o tú lo pides, la sesión cierra la tarea con `tarea-cerrar --relevo`: guarda los cambios y lanza `sistema/relevo.mjs`, que abre una sesión nueva en la misma pestaña de Herdr y cierra la vieja. Sin Herdr, el relevo lo haces tú: cierras la sesión y abres otra en la misma carpeta.

**Un coordinador por área.** Cada área tiene su `AGENTS.md` corto, sus permisos y su carpeta, y su coordinador solo trabaja ahí. El coordinador general trabaja en la raíz: mantiene el sistema (`sistema/`, `.claude/`, el `AGENTS.md` común) y crea las áreas. Si un área necesita algo de otra, le deja una tarea (`--area <otra>`) y la avisa; no lo hace por ella.

**Puertas humanas.** Enviar algo fuera (un correo, un registro, un trámite), comprometer dinero, firmar o hacer algo irreversible: la IA lo prepara, se para y te avisa. Por qué: es lo único que git no puede deshacer.

**Planificar y ejecutar por partes.** Para un trabajo no trivial, el coordinador escribe un plan breve, partido en hitos con su comprobación, y lo ejecuta él mismo, con un commit por hito: si la sesión se corta, la siguiente sabe dónde estaba. Solo delega en un subagente cuando compensa: salidas muy largas que no va a releer, trabajo independiente en paralelo o búsquedas en mucho código. Un `revisor` hace una sola ronda, y solo antes de algo irreversible o de publicar.

**Un script vigila el orden.** `sistema/orden.mjs` comprueba que cada cosa esté en su sitio, que los `AGENTS.md` no pasen de su tamaño, que no haya rutas de tu ordenador ni contraseñas en lo guardado, que `trabajo/<id>/` solo exista mientras su tarea está abierta y que no haya tareas caducadas. Se ejecuta solo antes de cada commit.

**Lo que se hace dos veces se convierte en script.** Lo repetitivo va a `scripts/<nombre>.mjs` del área, con `--ayuda` y `--prueba` (skill `script-nuevo`). Así no se vuelve a razonar: se ejecuta.

## Estructura de carpetas

```
.
├── AGENTS.md                 reglas comunes (máximo 5.000 bytes); CLAUDE.md es un enlace a él
├── CLAUDE.md -> AGENTS.md
├── README.md                 este fichero: cómo se usa, también sin IA
├── LICENSE
├── tareas.db                 tareas, notas, decisiones, hechos y áreas (SQLite, en git)
├── .gitignore                lo local de cada máquina (*.local.*, privado/, índice de búsqueda)
├── .gitattributes            diff de tareas.db como SQL
├── .agents/skills -> ../.claude/skills   las mismas skills para otras herramientas que lean AGENTS.md
├── .claude/
│   ├── settings.json         perfil del general: permisos, prohibiciones, hooks, modelo
│   ├── agents/               subagentes: ejecutora, revisor, probador-ui
│   └── skills/               area-nueva, proyecto-nuevo, script-nuevo, tarea-cerrar, tarea-planificar
├── sistema/                  scripts comunes, cada uno con --ayuda y --prueba
│   ├── tareas.mjs            la base: siguiente, lista, ver, nueva, cambiar, cerrar, nota, decision, hecho, buscar, sql, areas
│   ├── orden.mjs             vigilante del orden (lo llama el pre-commit)
│   ├── arranque.mjs          hook de arranque: fecha, rol, cuenta, filtro de privacidad y tarea siguiente
│   ├── relevo.mjs            relevo de sesiones por Herdr
│   ├── buscar.mjs            búsqueda por palabras y por significado en docs/, scripts/ y seudo/
│   ├── seudonimizar.mjs, seudonimo/   seudonimización de originales, motor de detección (seudonimo/servicio.mjs lo deja cargado) y OCR de fotos (seudonimo/ocr.swift)
│   ├── reidentificar.mjs           vuelta de lo seudonimizado a datos reales, fuera del vault
│   ├── privacidad/           hooks de privacidad (hook.mjs), su lógica (filtro.mjs) y el adaptador del mod (lote.mjs)
│   ├── mod-privacidad/       mod de Claude Code que seudonimiza todo lo que sale hacia el modelo (opcional)
│   ├── instalar-seudonimizar.mjs     prepara la seudonimización en la máquina
│   ├── evidencia.mjs         conservación de documentos web como prueba (sellos de tiempo, Wayback)
│   ├── lib.mjs               utilidades comunes (base, rol por carpeta, batería de pruebas)
│   ├── plantilla-AGENTS-area.md       AGENTS.md de partida de un área
│   ├── plantilla-AGENTS-proyecto.md   AGENTS.md de un proyecto de código (skill proyecto-nuevo)
│   └── git-hooks/pre-commit
└── <espacio>/<área>/         un área (ejemplo/area/ de muestra)
    ├── AGENTS.md             qué es, reglas propias, fronteras (máximo 3.000 bytes)
    ├── CLAUDE.md             @AGENTS.md
    ├── .claude/settings.json perfil del área
    ├── docs/                 documentación viva para operar sin IA, con los comandos exactos
    ├── fuentes/              originales intocables sin datos personales (manuales, fichas, acuses)
    ├── seudo/                 copias seudonimizadas de originales del Archivo
    ├── scripts/              scripts propios, con --ayuda y --prueba
    ├── trabajo/<id>/         temporal de una tarea abierta (plan.md); se borra al cerrarla
    └── privado/              ignorado por git: lo que no debe versionarse
```

No puede haber nada más: un fichero o carpeta fuera de este esquema hace fallar `orden.mjs` y el commit. Si un área necesita carpetas propias de código o configuración, las declara en su `AGENTS.md` con una línea `Carpetas propias: config/, otra/`. Las carpetas `docs/`, `fuentes/`, `scripts/` y `trabajo/` aparecen con su primer fichero.

## Privacidad: seudonimizar para la IA

### La idea en un minuto
Todo lo que lee una sesión de Claude Code se envía a Anthropic para que el modelo lo procese. Por eso, los documentos con datos personales (facturas, contratos, informes médicos) no se le dan tal cual: primero se hace una copia en la que los datos que identifican a alguien se cambian por marcadores. La IA entiende igual el documento (importes, fechas, conceptos), pero no ve el DNI, el IBAN ni el nombre real.

1. Tus **originales** están en el **Archivo**, una carpeta fuera del vault (por defecto `~/Documents/Archivo`). Claude Code tiene prohibido leerla.
2. `sistema/seudonimizar.mjs` coge un original, lo convierte a texto, busca los datos personales y escribe la copia en `<área>/seudo/<nombre>.md`, con esos datos cambiados por marcadores. No toca importes, fechas, consumos ni nombres de empresas: la IA los necesita.
3. El **mapa** que relaciona cada marcador con su dato real está en `~/.local/share/vg-ia/mapa.db`, fuera del vault y prohibido a la IA. El mismo dato da siempre el mismo marcador.
4. Para la vuelta, `sistema/reidentificar.mjs` pone los datos reales en un texto con marcadores (una carta que ha redactado la IA, por ejemplo) y lo deja en la carpeta `00 Bandeja/` del Archivo o en el portapapeles, nunca dentro del vault.
5. Además, unos **hooks de privacidad** vigilan lo que entra y sale de cada sesión (ver [Protección automática](#protección-automática-en-cada-sesión)).

La detección funciona por completo en tu ordenador. La hace [Microsoft Presidio](https://microsoft.github.io/presidio/), una herramienta libre para encontrar datos personales en textos, apoyada en [spaCy](https://spacy.io), una librería de lenguaje con modelos en español (y, si quieres, en catalán) que reconocen nombres de personas aunque no estén en ninguna lista. A eso se suman reconocedores propios para los datos españoles. El código está en `sistema/seudonimo/motor.py`.

**Qué se sustituye:** nombres por iniciales (`[A. B.]`, también en mayúsculas), DNI/NIE válidos (`[DNI-n]`, también partidos, sin el cero o con letras mal leídas por un escáner), tarjeta sanitaria (`[CIP-n]`), NSS, pasaporte, IBAN válido (`[IBAN-n ···1234]`), tarjetas bancarias, pólizas y contratos (`[POL-n ···1234]`), teléfonos, correos y direcciones (`[DIR-n Población]`, también abreviadas, en mayúsculas o rurales).

### Instalar (una vez por ordenador)

**1. Herramientas del sistema:**
```
brew install poppler          # pdftotext, para leer PDF (en Linux: el paquete poppler-utils)
brew install pandoc           # opcional en macOS (textutil viene de serie); en Linux, para doc, docx, rtf y odt
```
Y un Python 3.12 a 3.14 (`brew install python@3.14` o el del sistema).

**2. El motor de detección:**
```
node sistema/instalar-seudonimizar.mjs --comprobar   # dice qué hay y qué falta; no toca nada
node sistema/instalar-seudonimizar.mjs               # lo instala
```
Si lo repites, solo hace lo que falte. Lo que hace:
- crea `~/.local/share/vg-ia/`, accesible solo para tu usuario;
- crea ahí un entorno de Python (`venv`) con Presidio (`presidio-analyzer`, `presidio-anonymizer`), `spacy`, `phonenumbers` y, para leer hojas de Excel, `openpyxl` y `xlrd`;
- descarga el modelo de español de spaCy `es_core_news_lg` (con `--modelo es_core_news_md` ocupa menos y acierta menos) y, si lo pides con `--modelo-ca ca_core_news_lg` (o `ca_core_news_md`), el de catalán;
- escribe un `config.json` de ejemplo si no hay ninguno;
- comprueba `pdftotext`, `textutil` o pandoc, `brctl` y el Archivo.

A mano sería:
```
mkdir -p ~/.local/share/vg-ia && chmod 700 ~/.local/share/vg-ia
python3.14 -m venv ~/.local/share/vg-ia/venv
~/.local/share/vg-ia/venv/bin/pip install presidio-analyzer presidio-anonymizer spacy phonenumbers openpyxl xlrd
~/.local/share/vg-ia/venv/bin/python -m spacy download es_core_news_lg
~/.local/share/vg-ia/venv/bin/python -m spacy download ca_core_news_lg   # opcional: catalán
```
**Catalán:** si tus papeles llegan en catalán (o en los dos idiomas), instala `ca_core_news_lg` (o `ca_core_news_md`). El motor lo usa junto al español; `VG_SEUDO_MODELO_CA=ninguno` lo apaga. Sin él, `seudonimizar.mjs` avisa en cada documento y algún nombre en catalán podría escaparse. Su licencia es GPL 3.0: se descarga en tu ordenador y no se incluye en la plantilla.

**3. Configurar** `~/.local/share/vg-ia/config.json`. Ejemplo con datos inventados:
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
- `conservar`: palabras que no se tocan aunque parezcan un nombre (empresas, marcas, lugares). Se suma a la lista `NO_SON_PERSONAS` de `sistema/privacidad/filtro.mjs`, que ya trae productos y términos técnicos que el reconocedor toma por personas (Claude Code, Playwright CLI…): lo que esté en una de las dos no se sustituye como persona, aunque ya esté en el mapa. Añade aquí lo tuyo en vez de editar el filtro.
- `ner` (opcional): alcance del filtro de nombres en tiempo real (ver [Protección automática](#protección-automática-en-cada-sesión)). `{"activo": false}` lo apaga; `"extensiones"` amplía los ficheros que mira.

Este fichero lleva datos reales: no lo copies al vault ni se lo enseñes a la IA (lo tiene prohibido).

**4. Preparar el Archivo:**
```
mkdir -p ~/Documents/Archivo/"00 Bandeja"
```
Ordénalo por temas (por ejemplo `01 Hogar/`, `02 Banco/`, `03 Salud/`), con un `README.md` que diga qué va en cada uno. El nombre y la carpeta de un original aparecen en la cabecera de su copia: no pongas datos personales en ellos (si llevan un DNI, un IBAN o un teléfono, `seudonimizar.mjs` se niega a copiarlo).

**5. Comprobar:**
```
node sistema/seudonimizar.mjs --prueba                  # prueba con documentos inventados (necesita el motor instalado)
node sistema/reidentificar.mjs --prueba
node sistema/privacidad/filtro.mjs --canario    # "filtro OK": sustituye un IBAN y un DNI inventados en memoria
node sistema/privacidad/filtro.mjs --prueba
node sistema/privacidad/hook.mjs --prueba       # falla cerrado si el filtro no carga
```
Cada prueba admite `--rojo`, que le da la vuelta a las comprobaciones y tiene que salir con 3: así se ve que la prueba sabe fallar.

### Usar

**Seudonimizar un original**, desde la carpeta del área donde va la copia:
```
cd ejemplo/area
node ../../sistema/seudonimizar.mjs --archivo "01 Hogar/factura-luz.pdf"     # -> seudo/factura-luz.md
node ../../sistema/seudonimizar.mjs --archivo "<ruta>" --area <otra área>   # la copia va a otra área
node ../../sistema/seudonimizar.mjs <fichero> --salida seudo/x.md             # un fichero cualquiera
```
Admite PDF, texto (txt, md, csv, tsv, json), correo (eml), documentos (docx, doc, rtf, odt, html) hojas de Excel (xls, xlsx), como los extractos bancarios (cada hoja sale como una sección, con una fila por línea), y fotos (jpg, png, heic) de hojas impresas o escritas a mano, que se leen con el reconocimiento de texto de macOS sin salir del ordenador (solo macOS; necesita las herramientas de línea de órdenes de Xcode: `xcode-select --install`). El texto de una foto puede tener errores de lectura: los importes y las fechas se confirman con el original. La copia empieza con `origen: Archivo/<ruta>` y la fecha. El informe dice cuántas sustituciones hizo de cada tipo. Si después de sustituir queda un DNI/NIE, un IBAN, una tarjeta, un teléfono o un correo sin cambiar, sale con 1 y no escribe la copia. Si el original está en iCloud y no descargado, lo descarga con `brctl` y espera (solo macOS).

**Volver a datos reales:**
```
node sistema/reidentificar.mjs ejemplo/area/seudo/respuesta.md                 # -> Archivo/00 Bandeja/respuesta.md
node sistema/reidentificar.mjs ejemplo/area/seudo/respuesta.md --portapapeles  # o al portapapeles (pbcopy, solo macOS)
```

### Protección automática en cada sesión
Los hooks de privacidad están en el `.claude/settings.json` de la raíz y de cada área, todos con `onFailure: "block"`: si fallan, bloquean en lugar de dejar pasar. `sistema/privacidad/hook.mjs` es la entrada (solo usa Node, para poder bloquear aunque falle lo demás) y `filtro.mjs` hace el trabajo:
- **Al recibir la salida de una herramienta** (PostToolUse; todas, también las de MCP): cambia DNI/NIE, IBAN, tarjeta, NSS, CIP, pólizas de `config.json` y todo dato real ya conocido del mapa por su marcador.
- **Al enviar tú un mensaje** (UserPromptSubmit): si lleva un DNI/NIE, IBAN, tarjeta, NSS o CIP real, lo retiene y te dice qué marcador escribir (un hook no puede reescribir tu mensaje).
- **Antes de que la IA escriba o ejecute algo** (PreToolUse: `Edit`, `Write`, `Bash`, `Monitor` y MCP): lo deniega si usa un marcador que no existe en el mapa (uno inventado). Solo pone los datos reales cuando escribe en `00 Bandeja/` del Archivo. `sistema/` queda exento (sus pruebas llevan marcadores de ejemplo).
- **En tu pantalla** (MessageDisplay): ves los datos reales en lugar de los marcadores; el historial y el modelo siguen con marcadores.
- **Al arrancar** (SessionStart): `arranque.mjs` dice `filtro OK` o una línea `PRIVACIDAD:` si el filtro falla o faltan los hooks.

**Nombres, teléfonos y direcciones que aún no están en el mapa:** los busca el motor de detección, que se queda cargado en segundo plano (el servicio de nombres), solo en el alcance de `ner` de `config.json`: por defecto, el correo de Gmail y Microsoft 365 la lectura de documentos `.txt`, `.eml`, `.csv`, `.html`… y lo que devuelve el navegador (`playwright-cli`); nunca código ni el resto de Bash. El motor carga una vez (unos 6 s y unos 2 GB de RAM) y escucha en un socket solo de tu usuario (`~/.local/share/vg-ia/presidio.sock`). En ese alcance, si no responde, la salida se retiene. Solo macOS (agente de launchd):
```
node sistema/seudonimo/servicio.mjs --instalar    # arranca al iniciar sesión en el ordenador y se relanza si cae
node sistema/seudonimo/servicio.mjs --estado      # «servicio OK (modelo, pid, RAM)» o «servicio KO: motivo»
node sistema/seudonimo/servicio.mjs --desinstalar
```
Sin el servicio, el canario del filtro sale KO y el arranque muestra `PRIVACIDAD:`. Si no lo quieres (o no usas macOS), apágalo con `"ner": {"activo": false}` en `config.json`.

Si el filtro falla, el hook falla cerrado: sustituye la salida por un aviso con la misma forma, nunca deja pasar el dato.

### Mod de privacidad (opcional)
Los hooks ven las salidas de las herramientas, pero no todo lo que sale hacia el modelo. El mod (`sistema/mod-privacidad/`, un plugin de Claude Code) sustituye en memoria los datos personales por marcadores en todo lo que se envía: tu mensaje, ficheros con @, `CLAUDE.md`, skills, resultados de herramientas, subagentes y resúmenes de la conversación. Usa el mismo filtro, el mismo mapa y los mismos marcadores que `seudonimizar.mjs` (a través de `sistema/privacidad/lote.mjs`). Con el mod activo, el hook de tu mensaje ya no lo retiene: sale reescrito con marcadores.
```
node sistema/mod-privacidad/instalar.mjs --instalar [--binarios dejar|retener]   # para todas tus sesiones de Claude Code
node sistema/mod-privacidad/instalar.mjs --estado
node sistema/mod-privacidad/instalar.mjs --desinstalar
claude --plugin-dir sistema/mod-privacidad                                     # probarlo sin instalarlo
```
`--instalar` enlaza `~/.local/share/vg-ia/lote.mjs` al filtro, da de alta el catálogo local y el plugin para tu usuario (terminal, Desktop y VS Code) y escribe `VG_MOD_BINARIOS` en `~/.claude/settings.json`: `dejar` (por defecto) envía imágenes y PDF tal cual; `retener` los retiene y la IA deja de verlos. Tras cambiar el mod, repite `--instalar` y reinicia las sesiones abiertas. Los nombres que escribes en el mensaje no se tapan: el mod solo pide el servicio de nombres para lo que devuelve el navegador, y sin el servicio, eso se retiene.

### Qué protege y qué no
Protege:
- los documentos que pasan por `seudonimizar.mjs`: la IA trabaja con la copia seudonimizada, nunca con el original;
- los identificadores críticos (DNI/NIE, IBAN, tarjeta, NSS, CIP, pólizas) y todo lo ya conocido del mapa en lo que devuelve cualquier herramienta, y en tus mensajes (los retiene);
- la lectura del Archivo, del mapa y de `config.json` por Claude Code (prohibiciones).

No protege:
- lo que el reconocedor no ve: un nombre raro o en un formato inesperado puede pasar; revisa las primeras copias y añádelo a `personas`;
- lo que no son identificadores: el contexto (una dirección deducible, un cargo, una situación) puede delatar a alguien;
- sin el mod, lo que escribes en el mensaje salvo los identificadores críticos, las imágenes y lo que llega por conectores o navegador sin pasar por una herramienta filtrada;
- otras IA u otras herramientas: las prohibiciones y los hooks solo los aplica Claude Code;
- lo ya enviado: leer un fichero ya lo manda al proveedor;
- un hook que pase de su tiempo (15 s) no puede bloquear; además, cada llamada suma unos 100 ms de arranque de Node.

Solo macOS: el reconocimiento de texto de las fotos, `textutil` (en Linux, pandoc), `brctl` y la descarga de originales de iCloud, `pbcopy` (`reidentificar.mjs --portapapeles`), el servicio de nombres, las rutas de Homebrew `/opt/homebrew/bin` y la prohibición de `~/Library/Mobile Documents/com~apple~CloudDocs/Documents/Archivo`.

## Sesiones con Herdr (opcional)
Herdr es un multiplexor de terminal para agentes de IA: un programa que reúne varias sesiones en pestañas. El método usa un espacio de trabajo para el vault y una pestaña por coordinador: el general en la raíz y cada área en su carpeta. No es obligatorio; sin él, abres y cierras las sesiones a mano.
```
cd ejemplo/area && claude --dangerously-skip-permissions   # abrir un coordinador a mano
node sistema/relevo.mjs --lanzar                          # relevar la sesión de esta carpeta (lo hace tarea-cerrar --relevo)
node sistema/relevo.mjs --nuevo-coordinador ejemplo/area  # el general: crea la pestaña de un área y arranca su sesión
node sistema/relevo.mjs --reiniciar-coordinador ejemplo   # el general: reinicia la sesión de un área que no esté trabajando
```
El nombre de la pestaña es la `sesion` del área en `tareas.db` (`ejemplo` para `ejemplo/area`). El relevo no se hace si el área tiene cambios sin guardar en git (sale con 10 y lo dice). La primera vez en un ordenador, abre `claude` en la raíz y acepta la confianza en la carpeta.

## Configuración: cada ajuste y por qué

Claude Code lee sus ajustes de `.claude/settings.json`: qué puede hacer, qué tiene prohibido, qué modelo usa y qué hooks ejecuta. Lo más importante son las prohibiciones (`permissions.deny`): se aplican siempre, también cuando la IA trabaja sin pedirte permiso. Esta sección es de consulta: no hace falta leerla para empezar.

### Perfiles
Hay un perfil por carpeta: el de la raíz (coordinador general) y uno en cada área. El del área lo crea `area-nueva` copiando el de la raíz, con los hooks apuntando a `../../sistema/` y una prohibición más, `Edit(//**/sistema/**)`, para que un área no toque el núcleo común. Un área puede añadir sus prohibiciones (las órdenes de escritura de un equipo de solo lectura, por ejemplo). Los ajustes de cada máquina van en `settings.local.json`, ignorado por git. Las variables `env` del `settings.json` del proyecto se aplican cuando has aceptado la confianza en la carpeta.

| Ajuste | Valor | Por qué |
|---|---|---|
| `permissions.defaultMode` | `bypassPermissions` | autonomía: la IA no para a pedir permiso; la barrera son las prohibiciones (se aplican en todos los modos), los hooks y las puertas humanas del `AGENTS.md`. Desde el `settings.json` del proyecto este modo no surte efecto: arranca con `claude --dangerously-skip-permissions` (lo hace el relevo) o ponlo en `~/.claude/settings.json` |
| `permissions.deny` | ver abajo | lo que no debe pasar nunca, ni sin pedir permiso |
| `hooks` | arranque y privacidad | rol y tarea al abrir; filtro de datos personales |
| `model`, `effortLevel` y `modelSettings` | `opus`, `medium` | el coordinador decide, planifica y ejecuta: Opus en `medium` rinde bien a menos coste; `high` solo para planificar o diagnosticar. El esfuerzo de `modelSettings.<modelo>` manda sobre el general para ese modelo |
| `env.CLAUDE_CODE_SUBAGENT_MODEL` | `sonnet` | un subagente sin modelo propio no hereda Opus |
| `env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` | `1` | los subagentes no lanzan otros |
| `env.CLAUDE_CODE_DISABLE_FAST_MODE` | `1` | veto de `/fast` |
| `attribution` | vacío | sin coautoría de la IA en commits ni PR |
| `includeGitInstructions` | `false` | el `AGENTS.md` ya dice cómo hacer commits; menos contexto |
| `outputStyle` | `Concise` | respuestas cortas: el director lee mucho |
| `skillOverrides` | `off` en las integradas que el método no usa | menos contexto y ninguna skill que compita con las del vault |
| `disableClaudeAiConnectors` | `true` | Claude Code no carga los conectores de claude.ai (correo, calendario, documentos): ninguno entra sin decisión del director. Para usar uno, ponlo a `false` y deja prohibido lo que sea puerta humana |
| `deniedMcpServers` | servidores vetados | bloquea servidores MCP concretos aunque estén configurados (los del segundo proveedor, entre otros) |
| `crossSessionInbound` | `accept` | entrega a la sesión los mensajes de tus otras sesiones: es el canal por el que el general avisa a los coordinadores |

### Prohibiciones (`permissions.deny`)
- **Secretos**: `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gh`, claves privadas, el llavero (`security find-*`, `dump-keychain`, `export`).
- **Git local**: `git push`, `git remote add`, `git config --global`. Nada sale de la máquina por git.
- **Red y sistema**: `curl` y `wget` (la red va por las herramientas que se ven y se filtran), `sudo`, `su`, `rm -rf`.
- **Segundo proveedor de IA**: sus CLI y MCP (`agy`, `antigravity`, `nlm`, `notebooklm` y similares). Ver [Cuenta y proveedores](#cuenta-y-proveedores).
- **Conectores**: enviar, reenviar, etiquetar o marcar correo y modificar calendario o SharePoint: son puertas humanas. Borrar (correo, eventos, etiquetas, ficheros de SharePoint) no se prohíbe: se hace cuando la tarea o tú lo pedís. No hay reglas de confirmación (`permissions.ask` vacío): trabajando sin pedir permiso, una pregunta a mitad de tarea la deja parada; lo que deba pararse va en las prohibiciones. Leer correo y preparar borradores está permitido; Drive, Calendar y las búsquedas de calendario y SharePoint, prohibidos: el método no los usa y solo ampliarían lo que llega a la sesión.
- **Facturación**: `Workflow`, `ScheduleWakeup` y `ReportFindings` (ver [Vetos de facturación](#vetos-de-facturación)).
- **Diálogos**: `AskUserQuestion`, `EnterPlanMode` y `ExitPlanMode`. Trabajando sin pedir permiso, ninguna sesión abre una pregunta que la deje parada esperándote: lo que necesita de ti lo deja en la tarea (estado «espera al director») y te avisa. Por lo mismo, `permissions.ask` está vacío y no se usa `isolatePeerMachines` (el método no habla con sesiones de otras máquinas).
- **Datos personales**: el Archivo (`Read`/`Edit` y lectores de shell como `cat`, `pdftotext`, `grep` o `cp` sobre `Documents/Archivo`), el mapa y `config.json` de `~/.local/share/vg-ia/`.

Las prohibiciones solo las aplica Claude Code: otra IA en el mismo vault no las ve. Lo que deba pararse y no tenga prohibición lo para la propia IA (reglas del `AGENTS.md`).

### Modelo y esfuerzo por rol
| Rol | Modelo y esfuerzo | Cuándo |
|---|---|---|
| Coordinador (sesión) | Opus, `medium` (`high` para planificar o diagnosticar) | siempre; planifica y ejecuta él mismo |
| `ejecutora` | Sonnet, `medium` por defecto; el coordinador elige al lanzarla: Haiku si es literal, Opus si pide criterio o ya falló | un encargo acotado que conviene sacar de la conversación (largo o en paralelo) |
| `revisor` | Opus, `high` | una ronda antes de algo irreversible o de publicar |
| `probador-ui` | Sonnet, `medium` | probar una interfaz web con Playwright CLI |

Por qué: un solo subagente para hacer cambios, con el modelo elegido en cada encargo, evita mantener una escalera de agentes; Sonnet en esfuerzos altos rinde menos y cuesta más que Opus, así que si hace falta más, se lanza `ejecutora` con Opus. El modelo y el esfuerzo de cada subagente están en su cabecera (`.claude/agents/*.md`).

### Vetos de facturación
- **`/fast`**, vetado (`CLAUDE_CODE_DISABLE_FAST_MODE=1`).
- **Créditos de uso** (pago por encima del plan), desactivados en los ajustes de la cuenta.
- **ultracode**, solo si lo decide el director: ultracode orquesta subagentes con la herramienta `Workflow`, y por eso está prohibida (otra vía es `"disableWorkflows": true`). `ScheduleWakeup` (bucles `/loop` que se reprograman solos) y `ReportFindings` también están prohibidas: el trabajo lo marca la lista de tareas.

Por qué: ninguna sesión gasta por encima del plan sin que lo decida el director.

### Cuenta y proveedores
- **Entrenamiento con tus datos, desactivado** en los ajustes de privacidad de la cuenta: el vault lleva datos tuyos y de terceros. Lo que no deba salir de la máquina no se abre en una sesión: leerlo ya lo envía.
- **Segundo proveedor de IA, apagado.** Es un interruptor del método: `PROVEEDOR_SECUNDARIO_IA=false` en el `AGENTS.md` y sus prohibiciones en `settings.json`. Ninguna sesión lanza el CLI de otro proveedor ni le manda contenido. Por qué: cada proveedor más es otra política de datos y otra puerta de salida. Encenderlo es decisión del director: cambiar la regla y quitar sus prohibiciones en el mismo commit.
- **Sin credenciales de API** en el entorno ni en `.env`: `arranque.mjs` para la sesión si ve `ANTHROPIC_API_KEY` o `ANTHROPIC_AUTH_TOKEN`. Por qué: con clave se factura por uso de la API, no por la suscripción.

### Git
Repositorio local, sin remoto ni push; un commit por hito, nombrando los ficheros, nunca `-A`; sin coautoría de la IA; el hook `pre-commit` ejecuta `orden.mjs --staged`. Por qué: varias sesiones trabajan a la vez en el mismo vault y cada una guarda solo lo suyo; lo que no sale de la máquina no se filtra; el historial es la bitácora (los `docs/` no llevan relato histórico).

## Otras herramientas
- **Búsqueda** (`sistema/buscar.mjs`): busca por palabras (FTS5 de SQLite) y por significado (con el modelo local `BAAI/bge-m3`, que se instala con `--instalar` en `~/.local/share/vg-ia/`) en `docs/`, `scripts/` y `seudo/` de cada área y de la raíz; nunca en `fuentes/` ni `privado/`. El índice es local (`sistema/indice.local.db`, fuera de git). Sin el modelo, busca solo por palabras.
- **Evidencia documental** (`sistema/evidencia.mjs`): guarda documentos descargados de la web como prueba, con huellas (hashes), sellos de tiempo RFC 3161 (ACCV y FreeTSA) y capturas en Wayback Machine. Solo cuando lo decides tú.
- **Otras IA**: `.agents/skills` (en la raíz y en las áreas con skills) es un enlace a `.claude/skills`, para herramientas que lean `AGENTS.md`. Si falta: `mkdir -p .agents && ln -s ../.claude/skills .agents/skills`.

## Si algo falla
- **El commit falla con un error de `orden.mjs`**: hay algo fuera de sitio. `node sistema/orden.mjs --todo` dice qué y dónde.
- **Al arrancar sale `PRIVACIDAD:`**: el filtro de privacidad no carga. Comprueba la instalación (`node sistema/instalar-seudonimizar.mjs --comprobar` y `node sistema/privacidad/filtro.mjs --canario`). Si aún no quieres usarlo, desactiva sus hooks: quita `UserPromptSubmit`, `PreToolUse`, `PostToolUse` y `MessageDisplay` de los `hooks` de cada `.claude/settings.json` (para volver atrás, `git restore`).
- **El arranque se para hablando de una clave**: hay `ANTHROPIC_API_KEY` o `ANTHROPIC_AUTH_TOKEN` en el entorno. Quítala: el método funciona con la suscripción.
- **El relevo no abre la sesión nueva**: sin Herdr, ábrela tú (`claude --dangerously-skip-permissions` en la misma carpeta). Con Herdr, mira si el área tiene cambios sin guardar (`git status`).
- **Quieres deshacer algo**: `git log` para encontrar el commit y `git restore --source=<commit> -- <ruta>` para recuperar el fichero.

## Licencia
MIT (`LICENSE`).
