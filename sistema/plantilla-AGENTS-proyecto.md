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

## Criptografía (si el proyecto cifra, firma o usa TLS)
- TLS 1.3 sin fijar curvas (o con X25519MLKEM768 el primero). Node.js ≥ 24.7 con OpenSSL ≥ 3.5; el CI lo comprueba.
- Cifrar para un destinatario: híbrido ML-KEM-768 + X25519 con HKDF-SHA-256 (ML-KEM-1024 si debe durar más de 15 años); nunca uno solo.
- Simétrico: AES-256-GCM o ChaCha20-Poly1305 con nonce único de 96 bits; contraseñas con Argon2id; hash SHA-256 o superior.
- Firmas: Ed25519 para lo de vida corta; si se verifica después de 2030, Ed25519 + ML-DSA-65 o SLH-DSA. Sin FN-DSA ni HQC hasta su FIPS.
- Toda primitiva en un único módulo `crypto/`; lo cifrado lleva cabecera `{v, alg, kid}`. Solo `node:crypto` y WebCrypto, nada casero; secretos fuera del repositorio.
- Certificados: los normales de Let's Encrypt; nada de «certificados postcuánticos» de pago.

## Dónde está cada cosa
- <stack, carpetas y comandos: instalar, arrancar, probar, construir>.
