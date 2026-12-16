"""servicio.py: el motor de seudonimización (Presidio + spaCy) residente, en un socket Unix solo para este usuario.

Carga los modelos una vez y responde lo mismo que motor.py, sin arrancar Python en cada llamada. Lo usa el filtro de privacidad
(sistema/privacidad/filtro.mjs) para ver nombres, telefonos y direcciones nuevos. Lo controla sistema/seudonimo/servicio.mjs.

Protocolo: el cliente conecta, escribe un JSON y cierra su lado de escritura; el servicio responde un JSON y cierra.
  {"op": "ping"}                                   -> {"ok": true, "modelo": ..., "pid": ...}
  {"op": "analiza", "texto": T, "personas": [...], "polizas": [...], "conservar": [...]} -> {"spans": [...], "modelo": ...}
  error                                            -> {"error": "<motivo sin el texto>"}
Nunca escribe el texto ni los tramos en ningun registro.
"""
import json
import os
import signal
import socket
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import motor  # noqa: E402

TOPE = 4 * 1024 * 1024  # bytes por peticion


def ruta_socket():
    return os.environ.get("VG_PRESIDIO_SOCK") or os.path.expanduser("~/.local/share/vg-ia/presidio.sock")


def ya_responde(ruta):
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as c:
            c.settimeout(2)
            c.connect(ruta)
            c.sendall(b'{"op":"ping"}')
            c.shutdown(socket.SHUT_WR)
            return b'"ok"' in c.recv(4096)
    except OSError:
        return False


def lee(conn):
    partes, total = [], 0
    while True:
        b = conn.recv(65536)
        if not b:
            break
        total += len(b)
        if total > TOPE:
            raise ValueError("peticion demasiado grande")
        partes.append(b)
    return json.loads(b"".join(partes).decode("utf-8"))


def main():
    ruta = ruta_socket()
    carpeta = os.path.dirname(ruta)
    os.makedirs(carpeta, mode=0o700, exist_ok=True)
    if ya_responde(ruta):
        print("servicio: ya hay uno respondiendo en el socket", file=sys.stderr)
        sys.exit(0)
    if os.path.exists(ruta):
        os.unlink(ruta)
    cargado = motor.carga()
    modelo = cargado[2]
    os.umask(0o177)
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    srv.bind(ruta)
    os.chmod(ruta, 0o600)
    srv.listen(16)

    # al parar (launchd manda SIGTERM) se borra el socket: uno huerfano haria creer al canario que el servicio sigue vivo
    def salir(_sig, _frame):
        try:
            os.unlink(ruta)
        except OSError:
            pass
        sys.exit(0)

    signal.signal(signal.SIGTERM, salir)
    signal.signal(signal.SIGINT, salir)
    print("servicio: listo (" + modelo + ", pid " + str(os.getpid()) + ")", file=sys.stderr, flush=True)
    while True:
        conn, _ = srv.accept()
        with conn:
            conn.settimeout(30)
            try:
                datos = lee(conn)
                op = datos.get("op")
                if op == "ping":
                    r = {"ok": True, "modelo": modelo, "pid": os.getpid()}
                elif op == "analiza" and isinstance(datos.get("texto"), str):
                    r = motor.analiza(datos, cargado)
                else:
                    r = {"error": "peticion no valida"}
            except Exception as e:  # el motivo, nunca el texto
                r = {"error": type(e).__name__}
            try:
                conn.sendall(json.dumps(r, ensure_ascii=False).encode("utf-8"))
            except OSError:
                pass


if __name__ == "__main__":
    main()
