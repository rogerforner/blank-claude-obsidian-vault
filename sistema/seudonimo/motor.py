#!/usr/bin/env python3
# motor.py: deteccion de datos personales para sistema/seudonimizar.mjs (Presidio + spaCy es + ca + reconocedores propios de Espana).
# Entrada (stdin, JSON): {"texto": str, "personas": [str], "polizas": [regex], "conservar": [str]}
# Salida (stdout, JSON): {"spans": [{"ini", "fin", "tipo", "valor", "poblacion"?}], "modelo": str}
# Los desplazamientos van en unidades UTF-16 (los de las cadenas de JavaScript). Solo detecta: no guarda nada.
import json
import logging
import os
import re
import sys
import unicodedata

logging.disable(logging.WARNING)
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import phonenumbers  # noqa: E402
from presidio_analyzer import AnalyzerEngine, EntityRecognizer, RecognizerRegistry, RecognizerResult  # noqa: E402
from presidio_analyzer.nlp_engine import NlpEngineProvider  # noqa: E402
from presidio_analyzer.predefined_recognizers import SpacyRecognizer  # noqa: E402

# Prioridad al resolver solapes: el numero mas bajo gana; a igualdad, el tramo mas largo.
PRIORIDAD = {"IBAN": 1, "TARJ": 2, "DNI": 3, "NSS": 4, "CIP": 5, "PAS": 6, "POL": 7, "EMAIL": 8, "DIR": 9, "TEL": 10, "PER": 11}
LETRAS_DNI = "TRWAGMYFPDXBNJZSQVHLCKE"
FLAGS = re.UNICODE


def dni_normal(s):
    """DNI/NIE en forma canonica (DDDDDDDDL o XDDDDDDDL) o None. Misma especificacion que dniNormal() de seudonimo/comun.mjs."""
    s = unicodedata.normalize("NFKC", s).strip()
    if re.match(r"\d{2}[.\-/]\d{2}[.\-/]\d{4}\b", s):  # fecha dd.mm.aaaa seguida de letra
        return None
    m = re.fullmatch(r"([XYZxyz]?)[\s\u00a0.\-]*([0-9OoIl|](?:[\s\u00a0.\-]*[0-9OoIl|])*)[\s\u00a0.\-]*([A-Za-z])", s)
    if not m:
        return None
    pre, cuerpo, letra = m.groups()
    if re.search(r"[\s\u00a0.\-]", cuerpo) and (pre != pre.upper() or letra != letra.upper()):
        return None
    cuerpo = re.sub(r"[\s\u00a0.\-]", "", cuerpo)
    confusiones = len(re.findall(r"[OoIl|]", cuerpo))
    if confusiones > 2 or len(cuerpo) - confusiones < 6:
        return None
    b = re.sub(r"[Il|]", "1", re.sub(r"[Oo]", "0", cuerpo))
    if not re.fullmatch(r"[0-9]+", b):
        return None
    pre, letra = pre.upper(), letra.upper()
    largo = 7 if pre else 8
    while len(b) > largo and b[0] == "0":
        b = b[1:]
    if len(b) > largo or len(b) < largo - 1:
        return None
    b = b.zfill(largo)
    num = str("XYZ".index(pre)) + b if pre else b
    return pre + b + letra if LETRAS_DNI[int(num) % 23] == letra else None


def dni_valido(s):
    return dni_normal(s) is not None


def iban_valido(s):
    s = re.sub(r"[\s\-]", "", s).upper()
    if not re.fullmatch(r"[A-Z]{2}\d{2}[A-Z0-9]{11,30}", s):
        return False
    if s.startswith("ES") and len(s) != 24:
        return False
    r = s[4:] + s[:4]
    n = "".join(str(int(c, 36)) for c in r)
    return int(n) % 97 == 1


def luhn(s):
    d = [int(c) for c in re.sub(r"\D", "", s)]
    if not 13 <= len(d) <= 19:
        return False
    tot = 0
    for i, x in enumerate(reversed(d)):
        if i % 2:
            x *= 2
            if x > 9:
                x -= 9
        tot += x
    return tot % 10 == 0


def iin(s):
    d = re.sub(r"\D", "", s)
    return d[0] in "3456" or 2221 <= int(d[:4]) <= 2720


def nss_valido(s):
    d = re.sub(r"\D", "", s)
    if len(d) != 12:
        return False
    a, b, c = int(d[:2]), int(d[2:10]), int(d[10:])
    n = b + a * 10000000 if b < 10000000 else int(d[:10])
    return n % 97 == c


class Regex(EntityRecognizer):
    """Reconocedor por expresion regular con grupo de captura y validacion opcional."""

    def __init__(self, tipo, patron, grupo=0, valida=None, flags=FLAGS, contexto=None):
        super().__init__(supported_entities=[tipo], supported_language="es", name="re_" + tipo + str(id(self)))
        self.tipo, self.re, self.grupo, self.valida = tipo, re.compile(patron, flags), grupo, valida
        self.contexto = re.compile(contexto, re.I) if contexto else None

    def load(self):
        pass

    def analyze(self, text, entities, nlp_artifacts=None):
        out = []
        for m in self.re.finditer(text):
            ini, fin = m.span(self.grupo)
            if ini < 0 or fin <= ini:
                continue
            v = text[ini:fin]
            if self.valida and not self.valida(v, text, ini, fin):
                continue
            out.append(RecognizerResult(self.tipo, ini, fin, 1.0))
        return out


def ctx_antes(patron, ventana=60):
    r = re.compile(patron, re.I)
    return lambda v, t, i, f: bool(r.search(t[max(0, i - ventana):i]))


B = r"(?<![\w@./-])"   # inicio de token
E = r"(?![\w@-]|[.,]\w)"  # fin de token (permite punto o coma finales de frase)
PALABRA = r"[A-ZÁÉÍÓÚÀÈÌÒÙÏÜÑÇ][a-záéíóúàèìòùïüñç'’·]+"
# tipos de via: cada uno vale como esta (mayuscula inicial) y entero en mayusculas; los ambiguos en mayusculas
# (VIA, COSTA, CAMINO...) solo con CP y poblacion detras; los rurales admiten la falta de numero
_VIAS = ["C/", r"Cl?\.", "Calle", "Carrer", "Carrero", r"Avda\.?", r"Av\.", "Avenida", "Avinguda", r"Pza\.?", r"Pl\.", "Plaza", "Pla[çc]a",
         "Paseo", "Passeig", "Passatge", r"Ptge\.", r"P[º°]\.?", r"Ctra\.?", "Carretera", "Ronda", "Camino", "Cam[ií]", "Traves[ií]a", "Travessera", r"Trav\.", r"Urb\.",
         "Urbanizaci[oó]n", "Rambla", "Glorieta", "Partida", "Pol[ií]gono", r"Pol\.", "Diseminado", "Barrio", "Barri", "Callej[oó]n",
         "Cuesta", "Costa", "V[ií]a", "Plazuela", "Bulevar"]
_AMBIGUAS = {"V[ií]a", "Costa", "Cuesta", "Camino", "Cam[ií]", "Ronda", "Barrio", "Barri", "Rambla"}
_ABREV = [r"CL\.?", r"PG\.", r"Ptda\.", r"PTDA\.?", r"Pda\.", "Paraje", "PARAJE", "Paratge", "PARATGE"]
_RURALES = ["Partida", "PARTIDA", r"Ptda\.", r"PTDA\.?", r"Pda\.", "Paraje", "PARAJE", "Paratge", "PARATGE", "Diseminado", "DISEMINADO",
            "Pol[ií]gono", "POL[IÍ]GONO", r"Urb\.", r"URB\."]


def _alterna(lista):
    vistos = []
    for x in lista:
        if x not in vistos:
            vistos.append(x)
    return "(?:" + "|".join(vistos) + ")"


TIPOS_VIA = r"(?<![\w])" + _alterna(_VIAS + [v.upper() for v in _VIAS if v not in _AMBIGUAS] + _ABREV)
TIPOS_VIA_AMBIGUOS = r"(?<![\w])" + _alterna([v.upper() for v in _VIAS if v in _AMBIGUAS])
TIPOS_VIA_RURAL = r"(?<![\w])" + _alterna(_RURALES)
PISO = (r"(?:[,\s]+(?:\d{1,2}(?:r|n|t|è)(?:\s+\d{1,2}[aª]?)?(?![\w])|\d{1,2}\s?[º°ªoa]\s?-?\s?\d{0,2}\s?[º°ªa]?|\d{1,2}-\d{1,2}|(?:piso|planta|puerta|pta\.?|esc\.?|escalera|bloque|"
        r"bl\.?|portal|bajos?|baixos|[áa]tico|[àa]tic|entlo\.?|entresuelo|principal|pral\.?)(?:\s?[\wº°ª.-]{1,4})?|[A-Z](?=[\s,.;]|$)))*")
POB = (r"[A-ZÁÉÍÓÚÀÈÌÒÙÑÇ][\wÁÉÍÓÚÀÈÌÒÙÏÜÑÇáéíóúàèìòùïüñç'’·.\-]*(?:[ \t]+(?:(?:de|del|la|las|los|el|i|y|d'|l'|DE|DEL|LA|LAS|LOS|EL|I|Y|D'|L')[ \t]+"
       r"|(?:d'|l'|D'|L'|d’|l’|D’|L’))?[A-ZÁÉÍÓÚÀÈÌÒÙÑÇ(][\wÁÉÍÓÚÀÈÌÒÙÏÜÑÇáéíóúàèìòùïüñç'’·.\-)]*){0,5}")
KM = r"(?:km|Km|KM|p\.?k\.?)\.?\s?\d{1,4}(?:[.,]\d{1,3})?"
SIN_NUMERO = r"(?i:s/n|s\.n\.|sin n[úu]mero)(?![\w])"
POL_PARC = r"(?i:pol(?:[ií]gono|\.))[ \t]*\d{1,4}[ \t]*,?[ \t]*(?i:parc(?:ela|\.))[ \t]*\d{1,5}\b"
_SEP_VIA = r"(?:(?<=/)[ \t]*|[ \t]+)(?:(?:de|del|dels|de la|de les|de los|de las|d'|d’|la|el|les)[ \t]+)?"
_NOMBRE_VIA = r"[\wÁÉÍÓÚÀÈÌÒÙÏÜÑÇáéíóúàèìòùïüñç'’·.\- ]{2,60}?,?[ \t]*"
_NUMERO = (r"(?:(?:n[º°o.]\s?|n[uú]m\.?\s?|n[uú]mero\s)?\d{1,4}[ \t]?[A-Za-z]?\b|" + SIN_NUMERO + "|" + KM + r")"
           r"(?:[ \t]*,?[ \t]*" + KM + ")?")
URB_PARC = r"(?<![\w])(?:Urb\.|URB\.)" + _SEP_VIA + r"[\wÁÉÍÓÚÀÈÌÒÙÏÜÑÇáéíóúàèìòùïüñç'’·.\- ]{2,60}?,?[ \t]*(?i:parc(?:ela|\.))[ \t]*\d{1,5}\b"  # Urb. X, parcela N
_CP_DETRAS = r"(?=[ \t]*,?[ \t]*\n?[ \t]*(?:C\.?P\.?:?[ \t]*)?\d{5}[ \t,-]+[A-ZÁÉÍÓÚÀÈÌÒÙÑÇ])"
DIRECCION = (r"(?:" + TIPOS_VIA + _SEP_VIA + _NOMBRE_VIA + _NUMERO + PISO +
             r"|" + TIPOS_VIA_AMBIGUOS + _SEP_VIA + _NOMBRE_VIA + _NUMERO + PISO + _CP_DETRAS +
             r"|" + TIPOS_VIA_RURAL + _SEP_VIA + _NOMBRE_VIA + r"(?:" + POL_PARC + "|" + SIN_NUMERO + "|" + _CP_DETRAS + r")"
             r"|" + URB_PARC + r")"
             r"(?P<resto>(?:[ \t]*,?[ \t]*\n?[ \t]*(?:C\.?P\.?:?[ \t]*)?\d{5}[ \t,-]+(?P<pob1>" + POB + r"))"
             r"|(?:[ \t]*[,\-–][ \t]*(?P<pob2>" + POB + r")))?")


def reconocedores(polizas):
    rs = [
        Regex("DNI", B + r"(\d{2}\.?\d{3}\.?\d{3}[\s-]?[A-Za-z])" + E, 1, lambda v, *_: dni_valido(v)),
        Regex("DNI", B + r"([XYZxyz][\s-]?\d{7}[\s-]?[A-Za-z])" + E, 1, lambda v, *_: dni_valido(v)),
        # DNI/NIE sin cero, con ceros de mas, partidos o con O/I de OCR: busqueda solapada (lookahead), el tramo en el grupo 1
        Regex("DNI", B + r"(?=((?:[XYZ][ \t\u00a0.\-]{0,3})?\d(?:[ \t\u00a0.\-]{0,3}[0-9OoIl|]){5,9}[ \t\u00a0.\-]{0,3}[A-Za-z])" + E + ")", 1, lambda v, *_: dni_valido(v)),
        Regex("IBAN", B + r"([A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,4})?)" + E, 1, None),
        Regex("TARJ", B + r"((?:\d{4}[ -]?){3}\d{1,7}|\d{13,19})" + E, 1, lambda v, *_: luhn(v) and iin(v)),
        Regex("NSS", B + r"(\d{2}[ /-]?\d{8}[ /-]?\d{2})" + E, 1,
              lambda v, t, i, f: nss_valido(v) and (bool(re.search(r"[ /-]", v)) or ctx_antes(r"(seguridad social|afiliaci|\bNSS\b|\bNAF\b|\bN\.?A\.?F\.?)")(v, t, i, f))),
        Regex("CIP", r"(?i:\b(?:CIP(?:-SNS)?|tarjeta sanitaria|TSI|NUHSA|CIPA|c[oó]digo de identificaci[oó]n personal)\b[^\S\n]*(?:n[º°o.]*|n[uú]m(?:ero|\.)?|de|:|-|\s)*)"
                     r"([A-Z0-9](?:[A-Z0-9]|[ -](?=[A-Z0-9])){7,19})" + E, 1,
              lambda v, *_: sum(c.isdigit() for c in v) >= 4),
        Regex("CIP", B + r"([A-Z]{4}[ ]?\d[ ]?\d{6}[ ]?\d{2,3})" + E, 1, None),
        Regex("PAS", r"(?i:\b(?:pasaporte|passport|passaport)\b[^\S\n]*(?:n[º°o.]*|n[uú]m(?:ero|\.)?|no\.?|de|:|-|\s)*)([A-Z]{1,3}\d{6,7}|[A-Z0-9]{6,9})" + E, 1,
              lambda v, *_: sum(c.isdigit() for c in v) >= 5),
        Regex("EMAIL", r"(?<![\w.+-])([\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,})(?![\w-])", 1, None),
        Regex("POL", B + r"(ES\d{16}[A-Z]{2}(?:\d[FPCRXYZ])?)" + E, 1, None),  # CUPS
        Regex("DIR", DIRECCION, 0, None),
        Regex("DIR", B + "(" + POL_PARC + ")", 1, None),  # poligono N parcela N suelto
    ]
    pol = [r"(?i:\b(?:n[º°o.]?\s*(?:de\s+)?)?(?:p[oó]liza|contrato|cliente|abonado|n[uú]m(?:ero)?\.?\s+de\s+cliente)s?\b[^\S\n]*"
           r"(?:n[º°o.]*|n[uú]m(?:ero|\.)?|ref(?:erencia)?\.?|de|:|-|\s)*)([A-Z0-9][A-Z0-9./-]{3,30}[A-Z0-9])"]
    for i, p in enumerate(pol + list(polizas or [])):
        g = 1 if re.compile(p).groups >= 1 else 0
        rs.append(Regex("POL", p, g, (lambda v, *_: sum(c.isdigit() for c in v) >= 4) if i == 0 else None))
    return rs


HONORIFICOS = re.compile(r"^(?:(?:el|la|los|las|al|del|a|de|en)\s+)?(?:(?:Sr|Sra|Srta|Senyor|Senyora|D|Dª|Dña|Dn|Don|Doña|Dr|Dra|Excmo|Excma|Ilmo|Ilma)\.?\s+)+", re.I)
EMPRESA = re.compile(r"\b(S\.?\s?A\.?U?|S\.?\s?L\.?U?|S\.?\s?C\.?|C\.?B\.?|S\.?\s?Coop|SAU|SLU|Ltd|GmbH|Inc|Banco|Seguros|Mutua|Energ[ií]a|Clientes|"
                     r"Comunidad|Comercializadora|Distribuci[oó]n|Ayuntamiento|Ajuntament|Generalitat|Ministerio|Agencia|Hacienda|Servicio|Instituto|"
                     r"Hospital|Cl[ií]nica|Centro|Fundaci[oó]n|Asociaci[oó]n|Universidad|Colegio|Notar[ií]a|Gestor[ií]a|Calle|Avenida|Plaza|"
                     r"Associats|Asociados|Abogados|Advocats|Hermanos|Germans|Hijos|Fills|Consulting|Group|Grupo|C[ií]a|Compa[ñn][ií]a|"
                     r"Comunitat|Comercialitzadora|Distribu[iï]dora|Distribuci[oó]|Ag[eè]ncia|Servei|Institut|Centre|Fundaci[oó]|Associaci[oó]|Universitat|"
                     r"Col[·.]?legi|Notaria|Gestoria|Carrer|Avinguda|Pla[cç]a|Assegurances|M[uú]tua|Companyia|Hisenda|Ministeri|Diputaci[oó]|"
                     r"Consorci|Cooperativa|Parr[oò]quia|Esgl[eé]sia)\b", re.I)
# palabras que son apellido en medio de un nombre y organismo al principio ("Joan Cambra Puig" frente a "Cambra de Comerç")
ORG_INICIO = re.compile(r"(?:Cambra|Consell|Escola|Banc|Sant|Santa|San|Santo)\b", re.I)
PARTICULAS = {"de", "del", "la", "las", "los", "y", "i", "da", "das", "do", "dos", "van", "von", "di", "le", "el", "dels"}
# terminos de facturas y contratos que la pasada en forma de titulo puede tomar por nombres (se comparan con norm)
NO_PERSONA = {"termino", "potencia", "energia", "consumo", "factura", "contrato", "suministro", "periodo", "facturacion", "importe", "total",
              "lectura", "precio", "cliente", "titular", "datos", "condiciones", "generales", "particulares", "resumen", "detalle", "impuesto",
              "alquiler", "equipos", "peaje", "cargo", "pago", "forma", "fecha", "emision", "vencimiento", "referencia", "seguro", "poliza",
              "hogar", "recibo", "tarifa", "descuento", "cuota", "saldo", "cuenta", "oficina", "servicio", "atencion",
              "consejero", "delegado", "director", "directora", "juez", "persona", "sociedad", "empresa", "digitalmente", "producto",
              "conductor", "habitual", "propietarios", "edificio",
              "contracte", "subministrament", "terme", "rebut", "polissa", "consum", "periode", "facturacio", "import", "preu", "dades",
              "condicions", "generals", "particulars", "resum", "detall", "impost", "lloguer", "equips", "peatge", "carrec", "pagament",
              "data", "emissio", "venciment", "asseguranca", "llar", "descompte", "quota", "compte", "servei", "atencio", "conseller",
              "delegat", "jutge", "societat", "digitalment", "producte", "propietaris", "edifici", "client",
              "contractada", "fix", "mensual", "responsabilitat", "civil", "social", "danys", "canon", "immobles", "alcalde",
              "alcaldessa", "regidor", "regidora", "cognoms", "demandada", "maxima"}
# determinantes que descartan un nombre solo como primera palabra ("OTRA PERSONA", "ALTRA DOCUMENTACIO"); en medio pueden ser apellido
SOLO_INICIO = {"otra", "otro", "otras", "otros", "altra", "altre", "altres"}
# primera palabra que descarta un nombre tomado por contexto ("TITULAR DEL CONTRATO", "FIRMADO EN BARCELONA")
NO_INICIO = {"DE", "DEL", "LA", "LAS", "LOS", "EL", "EN", "POR", "A", "O", "AL", "ELS", "LES", "PER", "AMB", "NA"}
# siglas que la pasada en forma de titulo deja como estan
SIGLAS = {"DNI", "NIE", "NIF", "CIF", "IBAN", "CUPS", "NSS", "CIP", "IVA", "IRPF", "EUR", "KWH", "SA", "SL", "SAU", "SLU", "CB"}
MAY = "A-ZÁÉÍÓÚÀÈÌÒÙÏÜÑÇ"
DOS_MAYUS = re.compile(r"(?<!\w)[" + MAY + r"]{2,}[ \t]+[" + MAY + r"]{2,}(?!\w)")
PAL_MAYUS = re.compile(r"[^\W\d_]{2,}")
# nombre en mayusculas tras un contexto (Titular, Nombre, D., Sra., ...): de 2 a 5 palabras en la misma linea
PAL_NOMBRE = r"[" + MAY + r"][" + MAY + r"'’·\-]+"
PAL_TITULO = r"[" + MAY + r"][a-zà-ÿ'’·\-]+"
CONTEXTO_NOMBRE = re.compile(
    r"(?:(?<!\w)(?i:titular|nombre[ \t]+y[ \t]+apellidos|(?P<inv>apellidos[ \t]+y[ \t]+nombre)|nom[ \t]+i[ \t]+cognoms|(?P<inv2>cognoms[ \t]+i[ \t]+nom)|nombre|nom|firmado|signat)(?!\w)[ \t]*:[ \t]*"
    r"|(?<!\w)(?i:a[ \t]+nombre[ \t]+de|a[ \t]+nom[ \t]+de)(?!\w)(?:[ \t]*:[ \t]*|[ \t]+)"
    r"|(?<!\w)(?i:fdo\.)(?:[ \t]*:[ \t]*|[ \t]*)"
    r"|(?<!\w)(?i:dña\.|dª|d\.|don|doña|sr\.|sra\.|senyor|senyora|srta\.|dr\.|dra\.)(?:[ \t]*:[ \t]*|[ \t]+))"
    r"(?P<n>" + PAL_NOMBRE + r"(?:[ \t]+(?:(?:DE|DEL|DELS|LA|LAS|LOS|I|Y)[ \t]+){0,2}(?:[DL]['’])?" + PAL_NOMBRE + r"){1,4}"
    # "COGNOMS I NOM: APELLIDO APELLIDO, NOMBRE": la coma y el nombre de pila, solo tras ese contexto
    r"(?:(?(inv)|(?(inv2)|(?!))),[ \t]*" + PAL_NOMBRE + r"(?:[ \t]+" + PAL_NOMBRE + r")?)?)"
    r"(?![\w'’·\-])"
    # En, Na, N' (tratamientos catalanes) solo con dos palabras de nombre o mas detras y en forma de titulo; en mayusculas no
    # ("EN CASO DE IMPAGO") ni delante de Sant, Can, Cal, Son... ("En Sant Joan Despí, a 3 de març"); "en" en minuscula
    # tampoco (preposicion espanola: "en Santa Coloma"), lo cubren el NER catalan y recorta_persona
    r"|(?:(?<![\w'’])(?:En|Na|na)[ \t]+(?!(?:Sant|Santa|San|Can|Cal|Ca|Son|Sa|Es)\b)|(?<!\w)N['’])"
    r"(?P<t>" + PAL_TITULO + r"(?:[ \t]+(?:(?:de|del|dels|la|i|y)[ \t]+){0,2}(?:[dl]['’])?" + PAL_TITULO + r"){1,4})(?![\w'’·\-])")

# "Cognoms i nom: Bonet Sabaté, Aleix" en forma de titulo: apellidos, coma y nombre de pila (el NER deja el nombre de pila fuera)
INVERSO_TITULO = re.compile(
    r"(?<!\w)(?i:apellidos[ \t]+y[ \t]+nombre|cognoms[ \t]+i[ \t]+nom)[ \t]*:[ \t]*(?:\n[ \t]*)?"
    r"(?P<n>(?:(?:de|del|dels)[ \t]+(?:la[ \t]+)?|[dl]['’])?" + PAL_TITULO + r"(?:[ \t]+(?:(?:de|del|dels|la|i|y)[ \t]+){0,2}(?:[dl]['’])?" + PAL_TITULO + r"){0,3}"
    r",[ \t]*" + PAL_TITULO + r"(?:[ \t]+" + PAL_TITULO + r")?)(?![\w'’·\-])")


def es_mayus(w):
    return len(w) >= 2 and w.isupper() and w not in SIGLAS


def forma_titulo(s):
    """Copia de s con cada palabra en mayusculas (2 o mas letras, fuera de SIGLAS) en forma de titulo, sin cambiar la longitud."""
    def pal(m):
        w = m.group(0)
        if not es_mayus(w):
            return w
        return w[0] + "".join(c.lower() if len(c.lower()) == 1 else c for c in w[1:])
    return PAL_MAYUS.sub(pal, s)


def _sin_elision(p):
    return re.sub(r"^[dl]['’]", "", p, flags=re.I)


def no_persona(v):
    """Algun termino de NO_PERSONA en v, o un determinante de SOLO_INICIO como primera palabra ("L'ALTRA PART" incluido)."""
    pal = [_sin_elision(p) for p in re.split(r"[\s,-]+", v) if p]
    return bool(pal) and (any(norm(p) in NO_PERSONA for p in pal) or norm(pal[0]) in SOLO_INICIO)


def quita_terminos(texto, ini, fin):
    """Quita por los extremos del tramo los terminos de NO_PERSONA y las particulas que queden sueltas tras ellos
    ("TITULAR JOSEP PONS", "JOSE GARCIA LOPEZ CLIENTE", "BO SOCIAL" -> "BO"). Un termino en medio se queda: puede ser
    apellido ("JOSEP CIVIL PONS"). No queda nada con un determinante de SOLO_INICIO delante ("ALTRA DOCUMENTACIO") ni con un
    termino seguido de particula ("JUEZ DE PAZ", "REGIDORA DE MEDI AMBIENT"): lo que sigue es su complemento, no un nombre."""
    quitado = False
    while ini < fin:
        pal = list(re.finditer(r"[^\s,]+", texto[ini:fin]))
        if not pal:
            return ini, ini
        w = norm(_sin_elision(pal[0].group()))
        if w in SOLO_INICIO:
            return ini, ini
        if w in NO_PERSONA:
            if len(pal) > 1 and (pal[1].group().lower() in PARTICULAS or re.match(r"[dl]['’]", pal[1].group(), re.I)):
                return ini, ini
            ini += pal[1].start() if len(pal) > 1 else fin - ini
            quitado = True
            continue
        w = norm(_sin_elision(pal[-1].group()))
        if w in NO_PERSONA or w in PARTICULAS:
            fin = ini + pal[-1].start()
            while fin > ini and texto[fin - 1] in " \t\n,":
                fin -= 1
            quitado = True
            continue
        break
    return ini, fin


def tiene_mayus(v):
    return any(es_mayus(w) for w in PAL_MAYUS.findall(v))


def recorta_persona(texto, ini, fin):
    v = texto[ini:fin]
    # quitar tratamiento delante y puntuacion detras
    m = HONORIFICOS.match(v)
    hon = bool(m)
    if m:
        ini += m.end()
        v = texto[ini:fin]
    else:
        # En, Na, N' (tratamientos catalanes): siempre fuera del tramo; cuentan como tratamiento solo con dos palabras de
        # nombre o mas detras ("En Tortosa" y "d'en Robador" no)
        m = TRACTAMENT.match(v)
        if m:
            hon = dos_nombres(v[m.end():])
            ini += m.end()
            v = texto[ini:fin]
    if "\n" in v.strip():
        # un nombre que se come la linea siguiente ("Nombre Apellido\nDireccion"): se queda con la primera linea si vale sola
        k = ini + v.index("\n", len(v) - len(v.lstrip()))
        if len([p for p in texto[ini:k].split() if p.lower() not in PARTICULAS]) >= 2:
            fin = k
            v = texto[ini:fin]
    # articulo suelto delante ("La Pons"): fuera
    m2 = re.match(r"(?:(?:el|la|los|las|al|del)\s+)(?=\S)", v)
    if m2:
        ini += m2.end()
        v = texto[ini:fin]
    # cola que no es nombre: puntuacion, particulas ("Joan Cambra Puig i") y palabras en minuscula ("Maria Pons Riera ha pagat")
    while v:
        if v[-1] in " \t\n,.;:)(\"'":
            fin -= 1
            v = texto[ini:fin]
            continue
        m3 = re.search(r"\s+(\S+)$", v)
        if m3 and (m3.group(1).lower() in PARTICULAS or (m3.group(1)[0].islower() and not APOSTROFO.match(m3.group(1)))):
            fin = ini + m3.start()
            v = texto[ini:fin]
            continue
        break
    while v and v[0] in " \t\n,.;:)(\"'":
        ini += 1
        v = texto[ini:fin]
    if not hon:
        hon = bool(re.search(r"(?:\b(?:Sr|Sra|Srta|Senyor|Senyora|D|Dª|Dña|Don|Doña|Dr|Dra)\.?\s+)$", texto[max(0, ini - 8):ini], re.I))
    if not hon and dos_nombres(v):
        hon = bool(re.search(r"(?:(?<![\w'’])(?:En|Na|en|na)\s+|(?<!\w)N['’])$", texto[max(0, ini - 8):ini]))
    return ini, fin, v, hon


TRACTAMENT = re.compile(r"^(?:(?:En|EN|Na|NA|en|na)\s+|N['’](?=[" + MAY + r"]))")
APOSTROFO = re.compile(r"^[dl]['’][" + MAY + r"]")


def dos_nombres(v):
    """Dos palabras de nombre o mas (con mayuscula, fuera de PARTICULAS) en v."""
    return len([p for p in re.split(r"[\s-]+", v) if p and p.lower() not in PARTICULAS and (p[0].isupper() or APOSTROFO.match(p))]) >= 2


def persona_valida(v, hon, conservar):
    if not v or re.search(r"\d|@|/", v) or len(v) > 80 or v.count("\n") > 1:
        return False
    if EMPRESA.search(v) or ORG_INICIO.match(v):
        return False
    pal = re.split(r"[\s-]+", v)
    if any(norm(v) == norm(c) for c in conservar):
        return False
    nombres = [p for p in pal if p and p.lower() not in PARTICULAS]
    if not nombres or len(nombres) > 6:
        return False
    if not all((p[0].isupper() or APOSTROFO.match(p)) and re.fullmatch(r"[\wÀ-ÿ'’·.]+", p) for p in nombres):
        return False
    if all(norm(p) in {norm(c) for c in conservar} for p in nombres):
        return False
    return len(nombres) >= 2 or hon


def norm(s):
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s).strip().lower()


def telefonos(texto):
    out = []
    for m in phonenumbers.PhoneNumberMatcher(texto, "ES", leniency=phonenumbers.Leniency.VALID):
        num = m.number
        if phonenumbers.number_type(num) in (phonenumbers.PhoneNumberType.UNKNOWN,):
            continue
        out.append((m.start, m.end))
    return out


def personas_ner(texto, ini, fin, cfg):
    """Tramos de persona de un resultado del NER. Se parte por lineas en blanco: el modelo une a veces el final de un parrafo
    con el principio del siguiente ("Lucia\n\nLa Sra. Marta ...") y el tramo entero no valdria. El primer trozo vale como antes;
    los siguientes solo con tratamiento delante: el modelo no los ha juzgado solos y un tramo largo arrastra encabezados
    ("Festa de Sant Joan"). Los terminos de factura se recortan por los extremos (quita_terminos)."""
    out, k = [], ini
    cortes = [(ini + m.start(), ini + m.end()) for m in re.finditer(r"\n[ \t]*\n\s*", texto[ini:fin])]
    trozos = [(k, cortes[0][0])] + [(cortes[n][1], cortes[n + 1][0]) for n in range(len(cortes) - 1)] + [(cortes[-1][1], fin)] if cortes else [(ini, fin)]
    for n, (a, b) in enumerate(trozos):
        a, b, v, hon = recorta_persona(texto, a, b)
        if n > 0 and not hon:
            continue
        s = persona_tramo(texto, a, b, hon, cfg)
        if s:
            out.append(s)
    return out


def persona_tramo(texto, a, b, hon, cfg):
    """El tramo [a, b) ya recortado, sin terminos en los extremos y validado como persona; None si no queda nombre."""
    a2, b2 = quita_terminos(texto, a, b)
    if (a2, b2) != (a, b):
        if b2 <= a2:
            return None
        # el tratamiento sigue valiendo tras quitar el cargo ("Sra. Regidora Puig"); con particula detras ya no llega aqui
        a2, b2, v, hon2 = recorta_persona(texto, a2, b2)
        hon = hon or hon2
    else:
        v = texto[a2:b2]
    if not persona_valida(v, hon, cfg.get("conservar") or []):
        return None
    return {"ini": a2, "fin": b2, "tipo": "PER"}


def detecta(texto, cfg, analizador, nlp_ca=None):
    spans = []
    trozo = 100000
    i = 0
    while i < len(texto):
        j = min(len(texto), i + trozo)
        if j < len(texto):
            k = texto.rfind("\n\n", i + trozo // 2, j)
            if k < 0:
                k = texto.rfind("\n", i + trozo // 2, j)
            if k > i:
                j = k
        parte = texto[i:j]
        for r in analizador.analyze(text=parte, language="es"):
            tipo = {"PERSON": "PER"}.get(r.entity_type, r.entity_type)
            if tipo not in PRIORIDAD:
                continue
            if tipo == "PER":
                # la primera pasada tambien toma terminos por nombres ("BO SOCIAL", "MAXIMA DEMANDADA"): personas_ner los recorta
                spans += personas_ner(texto, r.start + i, r.end + i, cfg)
            else:
                spans.append({"ini": r.start + i, "fin": r.end + i, "tipo": tipo})
        # NER catalan, siempre en union con el espanol (no por senal de idioma). Medido de punta a punta (M3, 16 GB), con
        # 100 000 car.: solo es 3,11-3,19 s / ~1,4 GB; es + ca 5,09-5,18 s / ~2,5 GB, unos +2 s. Pasa del umbral de +1,5 s y
        # se acepta: la privacidad prima y activarlo por senal de idioma fallaria en campos cortos ("Nom: X").
        if nlp_ca is not None:
            for e in nlp_ca(parte).ents:
                if e.label_ == "PER":
                    spans += personas_ner(texto, e.start_char + i, e.end_char + i, cfg)
        for a, b in telefonos(parte):
            spans.append({"ini": a + i, "fin": b + i, "tipo": "TEL"})
        # nombres en mayusculas: segunda pasada del NER sobre una copia en forma de titulo (misma longitud, mismos desplazamientos)
        if DOS_MAYUS.search(parte):
            copia = forma_titulo(parte)
            assert len(copia) == len(parte)
            for r in analizador.analyze(text=copia, language="es", entities=["PERSON"]):
                if r.entity_type == "PERSON" and tiene_mayus(parte[r.start:r.end]):
                    spans += personas_ner(texto, r.start + i, r.end + i, cfg)
            if nlp_ca is not None:
                for e in nlp_ca(copia).ents:
                    if e.label_ == "PER" and tiene_mayus(parte[e.start_char:e.end_char]):
                        spans += personas_ner(texto, e.start_char + i, e.end_char + i, cfg)
        i = j
    # nombres en mayusculas tras un contexto (Titular:, Nombre:, D., Sra., ...)
    for m in CONTEXTO_NOMBRE.finditer(texto):
        g = "n" if m.group("n") is not None else "t"
        v = m.group(g)
        pal = [p for p in re.split(r"[\s,-]+", v) if p]
        if pal[0].upper() in NO_INICIO or no_persona(v):
            continue
        if persona_valida(v.replace(",", " "), True, cfg.get("conservar") or []):
            spans.append({"ini": m.start(g), "fin": m.end(g), "tipo": "PER"})
    for m in INVERSO_TITULO.finditer(texto):
        v = m.group("n")
        # en la linea siguiente a la etiqueta, solo si el NER ya ha visto ahi una persona (formulario vacio: "Domicilio, Poblacion")
        if "\n" in texto[m.start():m.start("n")] and not any(s["tipo"] == "PER" and s["ini"] < m.end("n") and m.start("n") < s["fin"] for s in spans):
            continue
        if not no_persona(v) and persona_valida(v.replace(",", " "), True, cfg.get("conservar") or []):
            spans.append({"ini": m.start("n"), "fin": m.end("n"), "tipo": "PER"})
    # personas conocidas (configuracion, mapa y las que el NER ha visto en este documento): coincidencia literal en todo el texto,
    # sin distinguir mayusculas, para que un nombre detectado una vez no se escape donde el NER falle
    vistas = [texto[s["ini"]:s["fin"]] for s in spans if s["tipo"] == "PER"]
    vistas = [v for v in vistas if len([p for p in v.split() if p.lower() not in PARTICULAS]) >= 2]
    for p in sorted({x for x in (cfg.get("personas") or []) + vistas if x and len(x.strip()) >= 3}, key=len, reverse=True):
        pal = [re.escape(w) for w in p.split()]
        rx = re.compile(r"(?<![\w])" + r"\s+".join(pal) + r"(?![\w])", re.I)
        for m in rx.finditer(texto):
            spans.append({"ini": m.start(), "fin": m.end(), "tipo": "PER", "conocida": True})
    # IBAN: validar y, si sobra cola, recortar grupos
    buenos = []
    for s in spans:
        if s["tipo"] == "IBAN":
            v = texto[s["ini"]:s["fin"]]
            while v and not iban_valido(v):
                k = max(v.rfind(" "), v.rfind("-"))
                if k <= 14:
                    v = ""
                    break
                v = v[:k]
            if not v:
                continue
            s["fin"] = s["ini"] + len(v)
        if s["tipo"] == "DIR":
            m = re.compile(DIRECCION, FLAGS).match(texto, s["ini"], s["fin"])
            pob = m and (m.group("pob1") or m.group("pob2"))
            if pob:
                pob = re.sub(r"\s+", " ", pob).strip(" .,-")
                s["poblacion"] = pob
            if m and m.group("resto") and pob is None:
                s["fin"] = m.start("resto")
            while s["fin"] > s["ini"] and texto[s["fin"] - 1] in ".,;: \t\n":
                s["fin"] -= 1
        buenos.append(s)
    # solapes: gana la prioridad mas alta y, a igualdad, el tramo mas largo
    buenos.sort(key=lambda s: (PRIORIDAD[s["tipo"]] - (0.5 if s.get("conocida") else 0), -(s["fin"] - s["ini"]), s["ini"]))
    elegidos = []
    for s in buenos:
        tapan = sorted((e for e in elegidos if s["ini"] < e["fin"] and e["ini"] < s["fin"]), key=lambda e: e["ini"])
        if not tapan:
            elegidos.append(s)
            continue
        # un nombre que pierde el solape puede llevar otro detras ("Ferrer Calvo, Lucia\nLucia Ferrer"): lo que queda fuera
        # del ganador se vuelve a validar como persona
        if s["tipo"] != "PER" or s.get("conocida"):
            continue
        k, restos = s["ini"], []
        for e in tapan:
            restos.append((k, e["ini"]))
            k = max(k, e["fin"])
        restos.append((k, s["fin"]))
        for a, b in restos:
            if b - a < 3:
                continue
            a, b, v, hon = recorta_persona(texto, a, b)
            r = persona_tramo(texto, a, b, hon, cfg) if b > a else None
            if r and not any(r["ini"] < e["fin"] and e["ini"] < r["fin"] for e in elegidos):
                elegidos.append(r)
    elegidos.sort(key=lambda s: s["ini"])
    return elegidos


def carga():
    """Carga una vez los modelos y los reconocedores fijos. Devuelve (analizador_base, nlp, nlp_ca, modelo)."""
    modelo = os.environ.get("VG_SEUDO_MODELO", "es_core_news_lg")
    import spacy.util
    if not spacy.util.is_package(modelo) and spacy.util.is_package("es_core_news_md"):
        modelo = "es_core_news_md"
    prov = NlpEngineProvider(nlp_configuration={
        "nlp_engine_name": "spacy",
        "models": [{"lang_code": "es", "model_name": modelo}],
        "ner_model_configuration": {"model_to_presidio_entity_mapping": {"PER": "PERSON"}, "labels_to_ignore": ["LOC", "ORG", "MISC"]},
    })
    nlp = prov.create_engine()
    # modelo catalan: VG_SEUDO_MODELO_CA (ninguno = sin catalan), respaldo ca_core_news_md; sin ninguno, solo espanol.
    # Solo tok2vec y ner: el resto de la cadena no hace falta para las entidades.
    modelo_ca = os.environ.get("VG_SEUDO_MODELO_CA", "ca_core_news_lg")
    if modelo_ca != "ninguno" and not spacy.util.is_package(modelo_ca) and spacy.util.is_package("ca_core_news_md"):
        modelo_ca = "ca_core_news_md"
    nlp_ca = None
    if modelo_ca != "ninguno" and spacy.util.is_package(modelo_ca):
        nlp_ca = spacy.load(modelo_ca, exclude=["parser", "lemmatizer", "morphologizer", "attribute_ruler", "senter"])
        modelo = modelo + "+" + modelo_ca
    return nlp, nlp_ca, modelo


def analiza(datos, cargado):
    """Lo que devuelve el motor para un texto: {"spans": [...], "modelo": ...}, con desplazamientos UTF-16."""
    nlp, nlp_ca, modelo = cargado
    texto = datos["texto"]
    # el registro depende de las polizas de cada llamada; crearlo es barato (los modelos ya estan cargados)
    reg = RecognizerRegistry(supported_languages=["es"])
    reg.add_recognizer(SpacyRecognizer(supported_language="es", supported_entities=["PERSON"]))
    for r in reconocedores(datos.get("polizas")):
        reg.add_recognizer(r)
    analizador = AnalyzerEngine(nlp_engine=nlp, registry=reg, supported_languages=["es"])
    spans = detecta(texto, datos, analizador, nlp_ca)
    # tabla de desplazamientos UTF-16
    acum, n = [0] * (len(texto) + 1), 0
    for k, ch in enumerate(texto):
        acum[k] = n
        n += 2 if ord(ch) > 0xFFFF else 1
    acum[len(texto)] = n
    out = []
    for s in spans:
        d = {"ini": acum[s["ini"]], "fin": acum[s["fin"]], "tipo": s["tipo"], "valor": texto[s["ini"]:s["fin"]]}
        if s.get("poblacion"):
            d["poblacion"] = s["poblacion"]
        out.append(d)
    return {"spans": out, "modelo": modelo}


def main():
    datos = json.loads(sys.stdin.read())
    sys.stdout.write(json.dumps(analiza(datos, carga()), ensure_ascii=False))


if __name__ == "__main__":
    main()
