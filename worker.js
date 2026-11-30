export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1. Validar código de invitación de clase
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

    // 2. Proxy seguro Moodle .ics (solo dominio oficial educastur.es)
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

    // 3. Servir archivos estáticos de /public
    return env.ASSETS.fetch(request);
  }
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

function parsearICS(texto) {
  const limpio = texto.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const bloques = limpio.split("BEGIN:VEVENT").slice(1);
  const ahora = Date.now() - 24 * 60 * 60 * 1000;
  const eventos = [];

  for (const bloque of bloques) {
    const cuerpo = bloque.split("END:VEVENT")[0];
    const titulo = extraerCampo(cuerpo, "SUMMARY");
    const inicioRaw = extraerCampo(cuerpo, "DTSTART");
    const categoria = extraerCampo(cuerpo, "CATEGORIES");
    const fecha = parsearFechaICS(inicioRaw);

    if (titulo && fecha && fecha.getTime() >= ahora) {
      eventos.push({
        id: "ics-" + fecha.getTime() + "-" + titulo.slice(0, 12),
        titulo: titulo.replace(/\\,/g, ",").replace(/\\n/g, " "),
        modulo_id: categoria ? categoria.split(",")[0].trim().slice(0, 12) : "MOODLE",
        tipo: /examen|prueba/i.test(titulo) ? "examen" : /tutor/i.test(titulo) ? "tutoria" : "entrega",
        fecha_hora: fecha.toISOString(),
        origen: "moodle"
      });
    }
  }

  return eventos.sort((a, b) => new Date(a.fecha_hora) - new Date(b.fecha_hora));
}

function extraerCampo(bloque, campo) {
  const regex = new RegExp(`^${campo}(?:;[^:]*)?:(.*)$`, "m");
  const match = bloque.match(regex);
  return match ? match[1].trim() : "";
}

function parsearFechaICS(raw) {
  if (!raw) return null;
  const m = raw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, h = "23", mi = "59", s = "00", z] = m;
  return new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}${z ? "Z" : ""}`);
}
