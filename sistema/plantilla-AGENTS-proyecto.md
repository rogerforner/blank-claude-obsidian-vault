# {{nombre}}

{{descripcion}}

## Cómo se trabaja aquí (perfil proyecto)
- Sesión larga: encadena tareas en la misma sesión; abre otra solo si el contexto pasa del 60 % o cambia el asunto.
- Lo pendiente vive en `TODO.md` (una línea por cosa) o en las issues del repositorio, no en el vault.
- Programas tú. Subagentes solo para trabajo independiente en paralelo (worktrees) o para buscar en mucho código.
- La comprobación son los tests y el build del proyecto, al terminar cada cambio. Revisión adversarial solo antes de publicar o si toca seguridad (autenticación, pagos, datos de usuarios).
- Lo estándar y conocido antes que lo ingenioso; nada de abstracciones para casos que no existen. Primero que funcione de punta a punta; luego se pule.
- Commits pequeños y frecuentes, sin coautoría de la IA.
- `README.md` al día: cómo se instala, se arranca y se prueba. Sin relato: eso es git.
- Español de España en lo que lea el director; código, comandos y citas, como estén.

## Puertas humanas (se prepara, se para y se avisa)
- Despliegue, dominios, pagos, altas en servicios o cualquier cosa pública o irreversible.{{push}}
- Datos personales reales no entran aquí: si aparece uno, para y avisa; ese trabajo vuelve al vault, con su filtro.
- Ni claves de API ni secretos en el repositorio: `.env` fuera de git.

## Dónde está cada cosa
- <stack, carpetas y comandos: instalar, arrancar, probar, construir>.
