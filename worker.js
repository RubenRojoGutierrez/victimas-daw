/* ==========================================================================
   ÍNDICE DE WORKER - Víctimas del Diseño de Aplicaciones (worker.js)
   ==========================================================================
   1.   ENTRYPOINT DEL WORKER (fetch)
        1.1  POST /api/validar-codigo (Código de invitación)
        1.2  GET  /api/moodle         (Proxy seguro .ics Educastur)
        1.3  Estáticos /public        (env.ASSETS)

   2.   UTILIDADES HTTP
        2.1  Respuesta JSON (json)

   3.   PARSER DE MOODLE (.ICS)
        3.1  parsearICS       (Lectura de VEVENT y armado de eventos)
        3.2  detectarModulo   (Mapeo de CATEGORIES / SUMMARY / DESCRIPTION a código DAW)
        3.3  extraerCampo     (Extracción y limpieza de propiedades iCalendar)
        3.4  parsearFechaICS  (Conversión de fechas iCalendar a Date)
   ========================================================================== */


/* ==========================================================================
   1. ENTRYPOINT DEL WORKER
   ========================================================================== */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1.1 Validar código de invitación de clase
    if (url.pathname === "/api/validar-codigo" && request.method === "POST") {
      try {
        const body = await request.json();
        const codigoUsuario = String(body?.codigo || "").trim().toUpperCase();
        const codigoValido = String(env.INVITE_CODE || "DAW2026").trim().toUpperCase();
        if (codigoUsuario && codigoUsuario === codigoValido) {
          return json({ ok: true });
        }
        return json({ ok: false, error: "Código de invitación incorrecto" }, 403);
      } catch {
        return json({ ok: false, error: "Petición no válida" }, 400);
      }
    }

    // 1.2 Proxy seguro Moodle .ics (solo dominio oficial educastur.es)
    if (url.pathname === "/api/moodle" && request.method === "GET") {
      const icsUrl = url.searchParams.get("url");
      if (!icsUrl) return json({ ok: false, error: "Falta el parámetro url" }, 400);

      let target;
      try {
        target = new URL(icsUrl);
      } catch {
        return json({ ok: false, error: "URL no válida" }, 400);
      }

      const esEducastur =
        target.protocol === "https:" &&
        (target.hostname === "educastur.es" || target.hostname.endsWith(".educastur.es"));

      if (!esEducastur) {
        return json({ ok: false, error: "Solo se permiten enlaces oficiales de educastur.es" }, 403);
      }

      try {
        const res = await fetch(target.toString(), {
          headers: { "User-Agent": "VictimasDAW-MoodleProxy/1.0" }
        });
        if (!res.ok) return json({ ok: false, error: `Error Moodle (${res.status})` }, 502);
        const raw = await res.text();
        const eventos = parsearICS(raw);
        return json({ ok: true, eventos });
      } catch {
        return json({ ok: false, error: "No se pudo conectar con Moodle Educastur" }, 502);
      }
    }

    // 1.3 Servir archivos estáticos de /public
    return env.ASSETS.fetch(request);
  }
};


/* ==========================================================================
   2. UTILIDADES HTTP
   ========================================================================== */

// 2.1 Respuesta JSON
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}


/* ==========================================================================
   3. PARSER DE MOODLE (.ICS)
   ========================================================================== */

// 3.1 Lectura de VEVENT y armado de eventos
function parsearICS(texto) {
  const limpio = texto.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const bloques = limpio.split("BEGIN:VEVENT").slice(1);
  const ahora = Date.now() - 24 * 60 * 60 * 1000;
  const eventos = [];

  for (const bloque of bloques) {
    const cuerpo = bloque.split("END:VEVENT")[0];
    const uid = extraerCampo(cuerpo, "UID");
    const tituloRaw = extraerCampo(cuerpo, "SUMMARY");
    const inicioRaw = extraerCampo(cuerpo, "DTSTART");
    const categoriaRaw = extraerCampo(cuerpo, "CATEGORIES");
    const descripcionRaw = extraerCampo(cuerpo, "DESCRIPTION");
    const fecha = parsearFechaICS(inicioRaw);

    if (tituloRaw && fecha && fecha.getTime() >= ahora) {
      const titulo = limpiarTextoICS(tituloRaw);
      const categoria = limpiarTextoICS(categoriaRaw);
      const descripcion = limpiarTextoICS(descripcionRaw);

      eventos.push({
        id: uid ? `ics-${uid}` : `ics-${fecha.getTime()}-${titulo.slice(0, 12)}`,
        titulo,
        modulo_id: detectarModulo(categoria, titulo, descripcion),
        tipo: /examen|parcial|prueba|convocatoria/i.test(titulo)
          ? "examen"
          : /tutor|videoconferencia|reuni[oó]n/i.test(titulo)
            ? "tutoria"
            : "entrega",
        fecha_hora: fecha.toISOString(),
        origen: "moodle"
      });
    }
  }

  return eventos.sort((a, b) => new Date(a.fecha_hora) - new Date(b.fecha_hora));
}

// 3.2 Mapeo de CATEGORIES / SUMMARY / DESCRIPTION a código de módulo DAW
function detectarModulo(categoria = "", titulo = "", descripcion = "") {
  // Normaliza tildes y convierte _, -, /, . en espacios para que \b funcione siempre
  const normalizar = (txt = "") =>
    txt
      .toUpperCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[_\-/.:,;()[\]]+/g, " ");

  // Orden importante: módulos específicos primero, DAW (Despliegue) al final
  const mapa = [
    ["DWES",  /\bDWES\b|\b0613\b|ENTORNO SERVIDOR|\bSERVIDOR\b/],
    ["DWEC",  /\bDWEC\b|\b0612\b|ENTORNO CLIENTE|\bCLIENTE\b/],
    ["DIW",   /\bDIW\b|\b0615\b|DISENO DE INTERFACES|\bINTERFACES\b/],
    ["PROY",  /\bPROY\b|\b0616\b|\bPROYECTO\b/],
    ["PROG",  /\bPROG\b|\b0485\b|PROGRAMACION/],
    ["BBDD",  /\bBBDD\b|\bBD\b|\b0484\b|BASES? DE DATOS/],
    ["SI",    /\bSI\b|\b0483\b|SISTEMAS INFORMATICOS/],
    ["LMSGI", /\bLMSGI\b|\bLM\b|\b0373\b|LENGUAJES? DE MARCAS/],
    ["ED",    /\bED\b|\b0487\b|ENTORNOS? DE DESARROLLO/],
    ["IPE",   /\bIPE\b|\bFOL\b|\bEIE\b|\b1709\b|\b1710\b|ITINERARIO PERSONAL|EMPRESA E INICIATIVA/],
    ["ING",   /\bING\b|\b0179\b|INGLES/],
    ["DIG",   /\bDIG\b|\b1665\b|DIGITALIZACION/],
    ["SOST",  /\bSOST\b|\b1708\b|SOSTENIBILIDAD/],
    ["DAW",   /\b0614\b|DESPLIEGUE|\bDEAW\b|\bDAW\b/]
  ];

  const buscar = (texto) => {
    const limpio = normalizar(texto);
    for (const [codigo, regex] of mapa) {
      if (regex.test(limpio)) return codigo;
    }
    return null;
  };

  const detectado = buscar(categoria) || buscar(titulo) || buscar(descripcion);
  if (detectado) return detectado;

  // Respaldo: mostrar la categoría tal cual venga en Moodle
  const catLimpia = categoria.split(",")[0].trim();
  return catLimpia ? catLimpia.slice(0, 24) : "MOODLE";
}

// 3.3 Extracción y limpieza de campos iCalendar
function extraerCampo(bloque, campo) {
  const regex = new RegExp(`^${campo}(?:;[^:]*)?:(.*)$`, "m");
  const match = bloque.match(regex);
  return match ? match[1].trim() : "";
}

function limpiarTextoICS(txt = "") {
  return txt
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\n/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// 3.4 Conversión de fechas iCalendar a Date
function parsearFechaICS(raw) {
  if (!raw) return null;
  const m = raw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, h = "23", mi = "59", s = "00", z] = m;
  return new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}${z ? "Z" : ""}`);
}
