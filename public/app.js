/* ==========================================================================
   ÍNDICE DE LÓGICA - Víctimas del Diseño de Aplicaciones (app.js)
   ==========================================================================
   1.   CONFIGURACIÓN Y ESTADO GLOBAL
        1.1  Cliente Supabase
        1.2  Objeto state y selector rápido ($)

   2.   UTILIDADES GENERALES
        2.1  Seguridad (esc, safeUrl)
        2.2  UI helpers y Modo Oscuro (showToast, showScreen, tema)
        2.3  Formateo de fechas y cuentas atrás
        2.4  Markdown seguro y extractos (renderMarkdown, stripMarkdown)

   3.   ARRANQUE, PWA Y AUTENTICACIÓN
        3.1  Service Worker e instalación PWA
        3.2  Flujo de sesión (initAuth, onAuthenticated, loadAppData)

   4.   EVENTOS UI Y NAVEGACIÓN
        4.1  Registro de listeners (bindEvents)
        4.2  Cambio de vista (switchView)

   5.   HELPERS DE DATOS
        5.1  Módulos, eventos próximos (con filtro .ics por matrícula), votos, progreso y NotebookLM

   6.   RENDERS DE VISTAS
        6.1  Orquestador y Onboarding
        6.2  Inicio (Hero, Siguiente, Exámenes con desplegable Top 7, Avisos y Módulos)
        6.3  Detalle de Módulo (Guías/Recursos, Checklist UTs y Fechas)
        6.4  Comunidad tipo Blog, tarjetas y sistema de votos (+1)
        6.5  Vista de lectura de Artículo / Guía
        6.6  Calendario y tarjetas de eventos
        6.7  Ajustes

   7.   ACCIONES Y ESCRITURA EN SERVIDOR
        7.1  Modal Aportar / Editar Recurso, Aviso o Guía (y Borrar)
        7.2  Modal Añadir Evento
        7.3  Sincronización Moodle .ics y Matrícula
   ========================================================================== */


/* ==========================================================================
   1. CONFIGURACIÓN Y ESTADO GLOBAL
   ========================================================================== */

// 1.1 Cliente Supabase
const SUPABASE_URL = "https://gcvjgwppqrikxipsusuv.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_OOydjdoncOM9euamKrKWWQ_Ucwa5j2c";

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// 1.2 Objeto state y selector rápido ($)
const state = {
  user: null,
  perfil: null,
  modulos: [],
  matriculas: new Map(), // modulo_id -> { modulo_id, notebooklm_personal_url }
  recursos: [],
  votos: [],
  eventos: [],
  moodleEventos: [],
  progreso: new Map(), // `${modulo_id}:${ut}` -> estado
  doneEvents: new Set(JSON.parse(localStorage.getItem("vdaw_done_events") || "[]")),
  currentView: "inicio",
  currentModuloId: null,
  currentUtFilter: "TODAS",
  currentComTab: "recientes",
  comModFilter: "TODOS",
  comSearch: "",
  currentArticuloId: null,
  prevViewBeforeArticulo: "comunidad",
  editingRecursoId: null,
  expandEntregas: false,
  expandExamenes: false,
  deferredPrompt: null,
  timer: null
};

const $ = (id) => document.getElementById(id);


/* ==========================================================================
   2. UTILIDADES GENERALES
   ========================================================================== */

// 2.1 Seguridad
function esc(str = "") {
  return String(str).replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}

function safeUrl(url = "") {
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch {
    return "";
  }
}

function normSearch(str = "") {
  return String(str)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

// 2.2 UI helpers y Modo Oscuro
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add("hidden"), 2600);
}

function showScreen(name) {
  ["loading", "login", "onboarding", "app"].forEach((s) => {
    $("screen-" + s).classList.toggle("hidden", s !== name);
  });
}

function applyTheme(isDark) {
  if (isDark) {
    document.documentElement.dataset.theme = "dark";
  } else {
    delete document.documentElement.dataset.theme;
  }
  const meta = $("meta-theme-color");
  if (meta) meta.setAttribute("content", isDark ? "#151513" : "#f6f4ef");
  $("icon-moon")?.classList.toggle("hidden", isDark);
  $("icon-sun")?.classList.toggle("hidden", !isDark);
}

function initTheme() {
  const saved = localStorage.getItem("vdaw_theme");
  const isDark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  applyTheme(isDark);
}

function toggleTheme() {
  const nextDark = document.documentElement.dataset.theme !== "dark";
  localStorage.setItem("vdaw_theme", nextDark ? "dark" : "light");
  applyTheme(nextDark);
}

// 2.3 Formateo de fechas y cuentas atrás
function formatCountdown(iso) {
  const diff = new Date(iso).getTime() - Date.now();
  if (diff <= 0) return "¡Hoy!";
  const d = Math.floor(diff / 86400000);
  const h = Math.floor((diff % 86400000) / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  return d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
}

function formatShortDate(iso) {
  return new Date(iso).toLocaleString("es-ES", {
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"
  });
}

function formatRelativeDate(iso) {
  if (!iso) return "";
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "ahora";
  if (mins < 60) return `hace ${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `hace ${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `hace ${days}d`;
  return new Date(iso).toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
}

// 2.4 Markdown seguro y extractos
function stripMarkdown(md = "") {
  return String(md)
    .replace(/```[\s\S]*?```/g, " [código] ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatInlineMd(escapedLine) {
  const codeSlots = [];
  let txt = escapedLine.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSlots.push(`<code>${code}</code>`) - 1;
    return `@@INLINECODE_${idx}@@`;
  });

  txt = txt.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, rawUrl) => {
    const clean = safeUrl(rawUrl.replace(/&amp;/g, "&"));
    return clean
      ? `<a href="${esc(clean)}" target="_blank" rel="noopener">${label}</a>`
      : label;
  });

  txt = txt
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");

  return txt.replace(/@@INLINECODE_(\d+)@@/g, (_, i) => codeSlots[Number(i)]);
}

function renderMarkdown(raw = "") {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  // 1. Extraer bloques de código antes de parsear líneas
  const codeBlocks = [];
  const withPlaceholders = text.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const cleanCode = code.replace(/\n$/, "");
    const label = esc((lang || "código").slice(0, 16));
    const html = `
      <div class="code-block">
        <div class="code-head">
          <span>${label}</span>
          <button type="button" class="copy-code-btn">Copiar</button>
        </div>
        <pre><code>${esc(cleanCode)}</code></pre>
      </div>
    `;
    const idx = codeBlocks.push(html) - 1;
    return `\n@@CODEBLOCK_${idx}@@\n`;
  });

  // 2. Parsear bloques línea a línea (todo el texto pasa por esc())
  const lines = withPlaceholders.split("\n");
  const out = [];
  let listType = null; // "ul" | "ol" | null
  let pBuf = [];

  const flushP = () => {
    if (!pBuf.length) return;
    out.push(`<p>${pBuf.join("<br>")}</p>`);
    pBuf = [];
  };
  const closeList = () => {
    if (!listType) return;
    out.push(`</${listType}>`);
    listType = null;
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      flushP();
      closeList();
      continue;
    }

    const cbMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
    if (cbMatch) {
      flushP();
      closeList();
      out.push(codeBlocks[Number(cbMatch[1])]);
      continue;
    }

    const h3 = trimmed.match(/^###\s+(.+)$/);
    if (h3) {
      flushP();
      closeList();
      out.push(`<h3>${formatInlineMd(esc(h3[1]))}</h3>`);
      continue;
    }

    const h2 = trimmed.match(/^#{1,2}\s+(.+)$/);
    if (h2) {
      flushP();
      closeList();
      out.push(`<h2>${formatInlineMd(esc(h2[1]))}</h2>`);
      continue;
    }

    const bq = trimmed.match(/^>\s?(.*)$/);
    if (bq) {
      flushP();
      closeList();
      out.push(`<blockquote>${formatInlineMd(esc(bq[1]))}</blockquote>`);
      continue;
    }

    const ul = trimmed.match(/^[-*]\s+(.+)$/);
    if (ul) {
      flushP();
      if (listType !== "ul") {
        closeList();
        out.push("<ul>");
        listType = "ul";
      }
      out.push(`<li>${formatInlineMd(esc(ul[1]))}</li>`);
      continue;
    }

    const ol = trimmed.match(/^\d+\.\s+(.+)$/);
    if (ol) {
      flushP();
      if (listType !== "ol") {
        closeList();
        out.push("<ol>");
        listType = "ol";
      }
      out.push(`<li>${formatInlineMd(esc(ol[1]))}</li>`);
      continue;
    }

    closeList();
    pBuf.push(formatInlineMd(esc(line)));
  }

  flushP();
  closeList();
  return out.join("");
}


/* ==========================================================================
   3. ARRANQUE, PWA Y AUTENTICACIÓN
   ========================================================================== */

// 3.1 Service Worker e instalación PWA
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  state.deferredPrompt = e;
  $("btn-install-pwa").classList.remove("hidden");
});

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  bindEvents();
  initAuth();
});

// 3.2 Flujo de sesión
async function initAuth() {
  if (SUPABASE_ANON_KEY.includes("PEGA_AQUI")) {
    showScreen("login");
    $("login-error").textContent = "Falta pegar tu SUPABASE_ANON_KEY en public/app.js (línea 2).";
    return;
  }

  const { data: { session } } = await sb.auth.getSession();
  if (!session) {
    showScreen("login");
    return;
  }
  await onAuthenticated(session.user);
}

async function onAuthenticated(user) {
  state.user = user;
  showScreen("loading");

  const [{ data: perfil }, { data: modulos }, { data: matriculas }] = await Promise.all([
    sb.from("perfiles").select("*").eq("id", user.id).maybeSingle(),
    sb.from("modulos").select("*").order("curso").order("id"),
    sb.from("matriculas").select("*").eq("usuario_id", user.id)
  ]);

  state.perfil = perfil || { id: user.id, nombre: user.user_metadata?.user_name || "Alumno", invitado_ok: false };
  state.modulos = modulos || [];
  state.matriculas = new Map((matriculas || []).map((m) => [m.modulo_id, m]));

  if (!state.perfil.invitado_ok) {
    renderOnboarding();
    showScreen("onboarding");
    $("onboarding-step-1").classList.remove("hidden");
    $("onboarding-step-2").classList.add("hidden");
    return;
  }

  if (state.matriculas.size === 0) {
    renderOnboarding();
    showScreen("onboarding");
    $("onboarding-step-1").classList.add("hidden");
    $("onboarding-step-2").classList.remove("hidden");
    return;
  }

  await loadAppData();
  showScreen("app");
  renderAll();

  if (state.perfil.moodle_ics_url) {
    syncMoodleIcs(false);
  }
  clearInterval(state.timer);
  state.timer = setInterval(renderInicio, 60000);
}

async function loadAppData() {
  const [{ data: recursos }, { data: votos }, { data: eventos }, { data: progreso }] = await Promise.all([
    sb.from("recursos").select("*").order("creado_en", { ascending: false }),
    sb.from("votos_recursos").select("*"),
    sb.from("eventos").select("*").order("fecha_hora", { ascending: true }),
    sb.from("progreso_ut").select("*").eq("usuario_id", state.user.id)
  ]);

  state.recursos = recursos || [];
  state.votos = votos || [];
  state.eventos = eventos || [];
  state.progreso = new Map((progreso || []).map((p) => [`${p.modulo_id}:${p.ut}`, p.estado]));
}


/* ==========================================================================
   4. EVENTOS UI Y NAVEGACIÓN
   ========================================================================== */

// 4.1 Registro de listeners
function bindEvents() {
  // Login GitHub
  $("btn-login-github").addEventListener("click", async () => {
    const { error } = await sb.auth.signInWithOAuth({
      provider: "github",
      options: { redirectTo: window.location.origin }
    });
    if (error) $("login-error").textContent = error.message;
  });

  // Onboarding Paso 1: Código
  $("btn-validate-code").addEventListener("click", async () => {
    const codigo = $("input-invite-code").value.trim();
    $("invite-error").textContent = "";
    try {
      const res = await fetch("/api/validar-codigo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo })
      });
      const data = await res.json();
      if (!data.ok) {
        $("invite-error").textContent = data.error || "Código incorrecto";
        return;
      }
      await sb.from("perfiles").update({ invitado_ok: true }).eq("id", state.user.id);
      state.perfil.invitado_ok = true;
      $("onboarding-step-1").classList.add("hidden");
      $("onboarding-step-2").classList.remove("hidden");
    } catch {
      $("invite-error").textContent = "Error al conectar con el servidor.";
    }
  });

  // Onboarding Paso 2: Guardar matrícula
  $("btn-save-onboarding").addEventListener("click", async () => {
    const checks = [...document.querySelectorAll("#onboarding-modules-list input:checked")];
    if (checks.length === 0) {
      showToast("Marca al menos un módulo");
      return;
    }
    const rows = checks.map((c) => ({ usuario_id: state.user.id, modulo_id: c.value }));
    const { error } = await sb.from("matriculas").upsert(rows);
    if (error) return showToast("Error guardando matrícula");
    await onAuthenticated(state.user);
  });

  // Navegación inferior y cabecera
  document.querySelectorAll(".nav-btn[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });
  $("btn-toggle-theme")?.addEventListener("click", toggleTheme);
  $("btn-header-profile").addEventListener("click", () => switchView("ajustes"));
  $("btn-back-inicio").addEventListener("click", () => switchView("inicio"));
  $("btn-sync-ics").addEventListener("click", () => syncMoodleIcs(true));

  // Volver desde lectura de artículo
  $("btn-back-articulo")?.addEventListener("click", () => {
    const dest = state.prevViewBeforeArticulo || "comunidad";
    if (dest === "modulo" && state.currentModuloId) {
      switchView("modulo");
      const mod = state.modulos.find((m) => m.id === state.currentModuloId);
      if (mod) renderModuloDetalle(mod);
    } else {
      switchView(dest === "articulo" ? "comunidad" : dest);
    }
  });

  // Acciones en vista de lectura de artículo
  $("btn-art-vote")?.addEventListener("click", () => {
    if (state.currentArticuloId) toggleVote(state.currentArticuloId);
  });
  $("btn-art-edit")?.addEventListener("click", () => {
    const r = state.recursos.find((x) => x.id === state.currentArticuloId);
    if (r) openModalAportar(r);
  });
  $("btn-art-delete")?.addEventListener("click", () => {
    if (state.currentArticuloId) deleteRecurso(state.currentArticuloId);
  });

  // Desplegables de Inicio (7 próximas entregas / exámenes)
  const toggleEntregas = () => {
    state.expandEntregas = !state.expandEntregas;
    if (state.expandEntregas) state.expandExamenes = false;
    renderInicio();
  };
  $("hero-task-card")?.addEventListener("click", toggleEntregas);
  $("card-siguiente")?.addEventListener("click", toggleEntregas);
  $("card-examenes")?.addEventListener("click", () => {
    state.expandExamenes = !state.expandExamenes;
    if (state.expandExamenes) state.expandEntregas = false;
    renderInicio();
  });

  // Pestañas de módulo
  $("mod-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;
    document.querySelectorAll("#mod-tabs .tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    ["recursos", "uts", "fechas"].forEach((t) => {
      $("mod-tab-" + t).classList.toggle("hidden", t !== btn.dataset.modtab);
    });
  });

  // Pestañas y buscador de comunidad
  $("com-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;
    state.currentComTab = btn.dataset.comtab;
    document.querySelectorAll("#com-tabs .tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    renderComunidad();
  });

  $("com-search")?.addEventListener("input", (e) => {
    state.comSearch = e.target.value;
    $("btn-clear-search")?.classList.toggle("hidden", !state.comSearch.trim());
    renderComunidad();
  });

  $("btn-clear-search")?.addEventListener("click", () => {
    state.comSearch = "";
    if ($("com-search")) $("com-search").value = "";
    $("btn-clear-search")?.classList.add("hidden");
    renderComunidad();
  });

  // Modales
  $("btn-fab-aportar").addEventListener("click", () => openModalAportar(null));
  $("btn-open-evento").addEventListener("click", openModalEvento);
  $("ap-tipo")?.addEventListener("change", syncAportarModalFields);
  document.querySelectorAll("[data-close]").forEach((b) => {
    b.addEventListener("click", () => $(b.dataset.close).classList.add("hidden"));
  });

  $("form-aportar").addEventListener("submit", submitAportar);
  $("form-evento").addEventListener("submit", submitEvento);

  // Calendario toggle .ics
  $("toggle-moodle-ics").addEventListener("change", renderCalendario);

  // Ajustes
  $("btn-save-ics").addEventListener("click", saveMoodleIcs);
  $("btn-save-matricula").addEventListener("click", saveAjustesMatricula);
  $("btn-install-pwa").addEventListener("click", async () => {
    if (!state.deferredPrompt) return;
    state.deferredPrompt.prompt();
    await state.deferredPrompt.userChoice;
    state.deferredPrompt = null;
    $("btn-install-pwa").classList.add("hidden");
  });
  $("btn-logout").addEventListener("click", async () => {
    await sb.auth.signOut();
    location.reload();
  });
}

// 4.2 Cambio de vista
function switchView(view) {
  state.currentView = view;
  if (view !== "modulo" && view !== "articulo") state.currentModuloId = null;
  ["inicio", "modulo", "comunidad", "calendario", "ajustes", "articulo"].forEach((v) => {
    $("view-" + v)?.classList.toggle("hidden", v !== view);
  });
  const navActive = view === "articulo" ? state.prevViewBeforeArticulo : view;
  document.querySelectorAll(".nav-btn[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === navActive);
  });
  if (view === "inicio") renderInicio();
  if (view === "comunidad") renderComunidad();
  if (view === "calendario") renderCalendario();
  if (view === "ajustes") renderAjustes();
  window.scrollTo({ top: 0, behavior: "instant" });
}


/* ==========================================================================
   5. HELPERS DE DATOS
   ========================================================================== */

// 5.1 Módulos, eventos próximos, votos, progreso y NotebookLM
function getMisModulos() {
  return state.modulos.filter((m) => state.matriculas.has(m.id));
}

function isMoodleEventoVisible(ev, misIds, conocidosIds) {
  const mod = ev.modulo_id;
  if (!mod || mod === "GENERAL" || mod === "MOODLE") return true;
  if (!conocidosIds.has(mod)) return true; // Códigos sin mapear o aún no dados de alta en modulos
  return misIds.has(mod);
}

function getAllUpcomingEvents() {
  const misIds = new Set(state.matriculas.keys());
  const conocidosIds = new Set(state.modulos.map((m) => m.id));
  const com = state.eventos.filter((e) => !e.modulo_id || misIds.has(e.modulo_id));
  const includeIcs = $("toggle-moodle-ics")?.checked ?? true;
  const ics = includeIcs
    ? state.moodleEventos.filter((e) => isMoodleEventoVisible(e, misIds, conocidosIds))
    : [];
  const all = [...com, ...ics];
  const now = Date.now() - 3600000;
  return all
    .filter((e) => new Date(e.fecha_hora).getTime() >= now && !state.doneEvents.has(e.id))
    .sort((a, b) => new Date(a.fecha_hora) - new Date(b.fecha_hora));
}

function getVoteCount(recursoId) {
  return state.votos.filter((v) => v.recurso_id === recursoId).length;
}

function hasVoted(recursoId) {
  return state.votos.some((v) => v.recurso_id === recursoId && v.usuario_id === state.user.id);
}

function getModuloProgress(mod) {
  let done = 0;
  for (let i = 1; i <= mod.total_uts; i++) {
    const st = state.progreso.get(`${mod.id}:UT${i}`);
    if (st === "entregada" || st === "aprobada") done++;
  }
  return { done, total: mod.total_uts, pct: Math.round((done / mod.total_uts) * 100) };
}

function openNotebook(moduloId) {
  const mat = state.matriculas.get(moduloId);
  const mod = state.modulos.find((m) => m.id === moduloId);
  const url = safeUrl(mat?.notebooklm_personal_url || mod?.notebooklm_url || "");
  if (url) {
    window.open(url, "_blank", "noopener");
  } else {
    showToast(`Añade tu enlace de NotebookLM para ${moduloId} en Ajustes`);
    switchView("ajustes");
  }
}


/* ==========================================================================
   6. RENDERS DE VISTAS
   ========================================================================== */

// 6.1 Orquestador y Onboarding
function renderAll() {
  renderInicio();
  renderComunidad();
  renderCalendario();
  renderAjustes();
}

function renderOnboarding() {
  $("onboarding-modules-list").innerHTML = state.modulos.map((m) => `
    <label class="mat-item">
      <div class="mat-check">
        <input type="checkbox" value="${esc(m.id)}" ${state.matriculas.has(m.id) ? "checked" : ""}>
        <span>${esc(m.id)} · ${esc(m.nombre)}</span>
      </div>
      <span style="font-size:11.5px;color:var(--muted);padding-left:28px;">${m.curso}.º DAW · ${m.total_uts} UTs</span>
    </label>
  `).join("");
}

// 6.2 Inicio (Hero, Siguiente, Exámenes con desplegable Top 7, Avisos y Módulos)
function renderInicio() {
  const upcoming = getAllUpcomingEvents();
  const entregas = upcoming.filter((e) => e.tipo !== "examen");
  const examenes = upcoming.filter((e) => e.tipo === "examen");
  const first = entregas[0] || upcoming[0];
  const second = entregas[1] || upcoming[1];

  // Hero próxima entrega
  if (first) {
    $("hero-task-meta").textContent = `${first.modulo_id || "DAW"} · ${first.titulo}`;
    $("hero-task-countdown").textContent = formatCountdown(first.fecha_hora);
    const btnDone = $("btn-hero-done");
    btnDone.classList.remove("hidden");
    btnDone.onclick = (e) => {
      e.stopPropagation();
      state.doneEvents.add(first.id);
      localStorage.setItem("vdaw_done_events", JSON.stringify([...state.doneEvents]));
      showToast("Marcada como hecha");
      renderInicio();
      renderCalendario();
    };
  } else {
    $("hero-task-meta").textContent = "Sin entregas próximas";
    $("hero-task-countdown").textContent = "Al día";
    $("btn-hero-done").classList.add("hidden");
  }

  // Desplegable de las siguientes 7 entregas/eventos
  $("hero-chevron").textContent = state.expandEntregas ? "Cerrar ▴" : "Ver 7 ▾";
  const heroListEl = $("hero-expand-list");
  heroListEl.classList.toggle("hidden", !state.expandEntregas);
  if (state.expandEntregas) {
    const top7 = (entregas.length ? entregas : upcoming).slice(0, 7);
    heroListEl.innerHTML = top7.length
      ? top7.map((ev) => `
          <div class="expand-row">
            <span class="expand-row-main"><strong>${esc(ev.modulo_id || "DAW")}</strong> · ${esc(ev.titulo)}</span>
            <span class="expand-row-time">${formatShortDate(ev.fecha_hora)}</span>
          </div>
        `).join("")
      : `<div style="font-size:12.5px;color:var(--muted);">No hay más entregas en el horizonte.</div>`;
  }

  // Mini tarjeta Siguiente
  if (second) {
    const dias = Math.max(0, Math.ceil((new Date(second.fecha_hora) - Date.now()) / 86400000));
    $("next-task-text").textContent = `${second.modulo_id || "DAW"} ${second.titulo} · ${dias}d`;
  } else {
    $("next-task-text").textContent = "Sin pendientes";
  }

  // Mini tarjeta Exámenes + desplegable Top 7
  const nextExam = examenes[0];
  const examDate = nextExam ? new Date(nextExam.fecha_hora) : new Date("2027-02-01T09:00:00");
  const examDays = Math.max(0, Math.ceil((examDate - Date.now()) / 86400000));
  $("exam-countdown-text").textContent = `Faltan ${examDays} días`;
  $("exam-chevron").textContent = state.expandExamenes ? "▴" : "▾";

  const examsPanel = $("exams-expand-panel");
  examsPanel.classList.toggle("hidden", !state.expandExamenes);
  if (state.expandExamenes) {
    const topExams = examenes.slice(0, 7);
    examsPanel.innerHTML = `
      <div class="eyebrow">PRÓXIMOS EXÁMENES</div>
      ${topExams.length
        ? topExams.map((ev) => `
            <div class="expand-row">
              <span class="expand-row-main"><strong>${esc(ev.modulo_id || "DAW")}</strong> · ${esc(ev.titulo)}</span>
              <span class="expand-row-time">${formatShortDate(ev.fecha_hora)}</span>
            </div>
          `).join("")
        : `<div style="font-size:12.5px;color:var(--muted);">No hay exámenes añadidos aún en el calendario.</div>`
      }
    `;
  }

  // Píldora último aviso relevante
  const misIds = new Set(state.matriculas.keys());
  const avisos = state.recursos
    .filter((r) => r.tipo === "aviso" && (!r.modulo_id || misIds.has(r.modulo_id)))
    .sort((a, b) => getVoteCount(b.id) - getVoteCount(a.id));

  if (avisos[0]) {
    const a = avisos[0];
    $("pill-aviso-text").textContent = `${a.modulo_id || "DAW"}${a.ut ? " · " + a.ut : ""}: ${a.titulo}`;
    $("pill-aviso-votes").textContent = `+${getVoteCount(a.id)}`;
    $("pill-aviso").onclick = () => openArticulo(a.id);
  } else {
    $("pill-aviso-text").textContent = "Sin avisos todavía. ¡Aporta el primero con +!";
    $("pill-aviso-votes").textContent = "";
    $("pill-aviso").onclick = () => openModalAportar(null);
  }

  // Grid 2x2 de Mis Módulos
  const mis = getMisModulos();
  $("dashboard-modules-grid").innerHTML = mis.map((m) => {
    const p = getModuloProgress(m);
    return `
      <div class="mod-card" data-open-mod="${esc(m.id)}">
        <div class="mod-card-top">
          <div>
            <div class="mod-code">${esc(m.id)}</div>
            <div class="mod-uts">${p.done}/${p.total} UTs</div>
          </div>
          <button class="nb-btn" data-nb-mod="${esc(m.id)}" title="Abrir NotebookLM">
            <svg viewBox="0 0 24 24"><path d="M5 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M8 4v16M3 8h2M3 12h2M3 16h2"/><rect x="11" y="8" width="5" height="3" rx="0.5"/></svg>
          </button>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${p.pct}%;background:${esc(m.color_hex)};"></div>
        </div>
      </div>
    `;
  }).join("");

  $("dashboard-modules-grid").querySelectorAll("[data-open-mod]").forEach((card) => {
    card.addEventListener("click", () => openModulo(card.dataset.openMod));
  });
  $("dashboard-modules-grid").querySelectorAll("[data-nb-mod]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openNotebook(btn.dataset.nbMod);
    });
  });
}

// 6.3 Detalle de Módulo
function openModulo(moduloId) {
  state.currentModuloId = moduloId;
  state.currentUtFilter = "TODAS";
  const mod = state.modulos.find((m) => m.id === moduloId);
  if (!mod) return;

  $("mod-title").textContent = mod.id;
  $("mod-subtitle").textContent = mod.nombre;
  $("btn-mod-notebook").onclick = () => openNotebook(mod.id);

  // Reset pestaña activa a Guías y Recursos
  document.querySelectorAll("#mod-tabs .tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.modtab === "recursos");
  });
  $("mod-tab-recursos").classList.remove("hidden");
  $("mod-tab-uts").classList.add("hidden");
  $("mod-tab-fechas").classList.add("hidden");

  renderModuloDetalle(mod);
  switchView("modulo");
}

function renderModuloDetalle(mod) {
  // Chips filtro UT
  const uts = ["TODAS", ...Array.from({ length: mod.total_uts }, (_, i) => `UT${i + 1}`)];
  $("mod-ut-filter").innerHTML = uts.map((u) => `
    <button class="chip ${state.currentUtFilter === u ? "active" : ""}" data-ut="${u}">${u}</button>
  `).join("");
  $("mod-ut-filter").querySelectorAll(".chip").forEach((c) => {
    c.addEventListener("click", () => {
      state.currentUtFilter = c.dataset.ut;
      renderModuloDetalle(mod);
    });
  });

  // Guías y recursos filtrados
  const recs = state.recursos
    .filter((r) => r.modulo_id === mod.id && (state.currentUtFilter === "TODAS" || (r.ut || "").toUpperCase() === state.currentUtFilter))
    .sort((a, b) => getVoteCount(b.id) - getVoteCount(a.id));

  $("mod-recursos-list").innerHTML = recs.length
    ? recs.map(renderRecursoCard).join("")
    : `<div class="card" style="font-size:13px;color:var(--muted);">Sin guías ni recursos todavía para ${esc(state.currentUtFilter)}. Pulsa <strong>+</strong> para aportar.</div>`;
  bindRecursoCards($("mod-recursos-list"));

  // Checklist UTs
  $("mod-uts-list").innerHTML = Array.from({ length: mod.total_uts }, (_, i) => {
    const ut = `UT${i + 1}`;
    const est = state.progreso.get(`${mod.id}:${ut}`) || "pendiente";
    return `
      <div class="ut-row">
        <strong>${ut}</strong>
        <button class="ut-state ut-${est}" data-cycle-ut="${ut}">${est.toUpperCase()}</button>
      </div>
    `;
  }).join("");

  $("mod-uts-list").querySelectorAll("[data-cycle-ut]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ut = btn.dataset.cycleUt;
      const order = ["pendiente", "entregada", "aprobada"];
      const actual = state.progreso.get(`${mod.id}:${ut}`) || "pendiente";
      const next = order[(order.indexOf(actual) + 1) % order.length];
      state.progreso.set(`${mod.id}:${ut}`, next);
      renderModuloDetalle(mod);
      renderInicio();
      await sb.from("progreso_ut").upsert({
        usuario_id: state.user.id, modulo_id: mod.id, ut, estado: next
      });
    });
  });

  // Fechas del módulo (comunitarias + Moodle .ics detectadas)
  const evs = getAllUpcomingEvents().filter((e) => e.modulo_id === mod.id);
  $("mod-fechas-list").innerHTML = evs.length
    ? evs.map(renderEventoCard).join("")
    : `<div class="card" style="font-size:13px;color:var(--muted);">No hay fechas registradas para ${esc(mod.id)}.</div>`;
}

// 6.4 Comunidad tipo Blog, tarjetas y sistema de votos (+1)
function getTipoBadge(tipo) {
  if (tipo === "guia") return `<span class="tag tag-guia">📝 guía</span>`;
  if (tipo === "aviso") return `<span class="tag tag-aviso">⚠️ aviso</span>`;
  return `<span class="tag">${esc(tipo)}</span>`;
}

function renderRecursoCard(r) {
  const votes = getVoteCount(r.id);
  const voted = hasVoted(r.id);
  const excerpt = r.nota ? stripMarkdown(r.nota) : "";
  const rel = formatRelativeDate(r.creado_en);
  return `
    <div class="item-card clickable" data-open-art="${esc(r.id)}">
      <div class="item-top">
        <div style="min-width:0;flex:1;">
          <div class="item-title">${esc(r.titulo)}</div>
          ${excerpt ? `<div class="item-excerpt">${esc(excerpt)}</div>` : ""}
        </div>
        <button class="vote-btn ${voted ? "voted" : ""}" data-vote="${esc(r.id)}">+${votes}</button>
      </div>
      <div class="item-meta">
        ${getTipoBadge(r.tipo)}
        ${r.modulo_id ? `<span class="tag">${esc(r.modulo_id)}</span>` : `<span class="tag">GENERAL</span>`}
        ${r.ut ? `<span class="tag">${esc(r.ut)}</span>` : ""}
        ${r.url ? `<span>🔗</span>` : ""}
        <span>por ${esc(r.autor_nombre)}${rel ? " · " + rel : ""}</span>
      </div>
    </div>
  `;
}

async function toggleVote(id) {
  if (hasVoted(id)) {
    state.votos = state.votos.filter((v) => !(v.recurso_id === id && v.usuario_id === state.user.id));
    await sb.from("votos_recursos").delete().eq("usuario_id", state.user.id).eq("recurso_id", id);
  } else {
    state.votos.push({ usuario_id: state.user.id, recurso_id: id });
    await sb.from("votos_recursos").insert({ usuario_id: state.user.id, recurso_id: id });
  }
  if (state.currentView === "articulo" && state.currentArticuloId === id) {
    renderArticulo();
  } else if (state.currentView === "modulo" && state.currentModuloId) {
    renderModuloDetalle(state.modulos.find((m) => m.id === state.currentModuloId));
  } else {
    renderComunidad();
  }
  renderInicio();
}

function bindRecursoCards(container) {
  container.querySelectorAll("[data-vote]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleVote(btn.dataset.vote);
    });
  });
  container.querySelectorAll("[data-open-art]").forEach((card) => {
    card.addEventListener("click", () => openArticulo(card.dataset.openArt));
  });
}

function renderComunidad() {
  // Chips de filtro por módulo
  const chipsContainer = $("com-mod-filter");
  if (chipsContainer) {
    const chips = ["TODOS", "GENERAL", ...state.modulos.map((m) => m.id)];
    chipsContainer.innerHTML = chips.map((c) => `
      <button class="chip ${state.comModFilter === c ? "active" : ""}" data-cmod="${esc(c)}">${esc(c)}</button>
    `).join("");
    chipsContainer.querySelectorAll(".chip").forEach((b) => {
      b.addEventListener("click", () => {
        state.comModFilter = b.dataset.cmod;
        renderComunidad();
      });
    });
  }

  let list = [...state.recursos];

  // Filtro por pestaña
  if (state.currentComTab === "guias") {
    list = list.filter((r) => r.tipo === "guia");
  } else if (state.currentComTab === "avisos") {
    list = list.filter((r) => r.tipo === "aviso");
  } else if (state.currentComTab === "top") {
    list.sort((a, b) => getVoteCount(b.id) - getVoteCount(a.id));
  }

  // Filtro por módulo
  if (state.comModFilter === "GENERAL") {
    list = list.filter((r) => !r.modulo_id);
  } else if (state.comModFilter !== "TODOS") {
    list = list.filter((r) => r.modulo_id === state.comModFilter);
  }

  // Filtro por buscador
  const q = normSearch(state.comSearch.trim());
  if (q) {
    list = list.filter((r) => {
      const hay = normSearch(`${r.titulo} ${r.nota || ""} ${r.modulo_id || "general"} ${r.ut || ""} ${r.autor_nombre || ""}`);
      return hay.includes(q);
    });
  }

  $("com-list").innerHTML = list.length
    ? list.map(renderRecursoCard).join("")
    : `<div class="card" style="font-size:13px;color:var(--muted);">No hay entradas que coincidan. Pulsa <strong>+</strong> para publicar una guía o aviso.</div>`;
  bindRecursoCards($("com-list"));
}

// 6.5 Vista de lectura de Artículo / Guía
function openArticulo(id) {
  if (state.currentView !== "articulo") {
    state.prevViewBeforeArticulo = state.currentView;
  }
  state.currentArticuloId = id;
  renderArticulo();
  switchView("articulo");
}

function renderArticulo() {
  const r = state.recursos.find((x) => x.id === state.currentArticuloId);
  if (!r) {
    switchView("comunidad");
    return;
  }

  const votes = getVoteCount(r.id);
  const voted = hasVoted(r.id);
  const btnVote = $("btn-art-vote");
  btnVote.textContent = `+${votes}`;
  btnVote.classList.toggle("voted", voted);

  const isOwner = state.user && r.autor_id === state.user.id;
  $("art-owner-actions")?.classList.toggle("hidden", !isOwner);

  const rel = formatRelativeDate(r.creado_en);
  const editTag = r.editado_en ? " · editado" : "";
  $("art-meta").innerHTML = `
    ${getTipoBadge(r.tipo)}
    ${r.modulo_id ? `<span class="tag">${esc(r.modulo_id)}</span>` : `<span class="tag">GENERAL</span>`}
    ${r.ut ? `<span class="tag">${esc(r.ut)}</span>` : ""}
    <span>por ${esc(r.autor_nombre)}${rel ? " · " + rel : ""}${editTag}</span>
  `;

  $("art-title").textContent = r.titulo;

  const link = safeUrl(r.url || "");
  const linkEl = $("art-link");
  if (link) {
    linkEl.href = link;
    $("art-link-url").textContent = link.replace(/^https?:\/\//, "");
    linkEl.classList.remove("hidden");
  } else {
    linkEl.classList.add("hidden");
  }

  const bodyEl = $("art-body");
  bodyEl.innerHTML = r.nota
    ? renderMarkdown(r.nota)
    : `<p style="color:var(--muted);font-size:13px;">Esta entrada no tiene texto adicional.</p>`;

  // Botones de copiar dentro de bloques de código
  bodyEl.querySelectorAll(".copy-code-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const code = btn.closest(".code-block")?.querySelector("pre code")?.textContent || "";
      try {
        await navigator.clipboard.writeText(code);
        btn.textContent = "Copiado ✓";
        setTimeout(() => { btn.textContent = "Copiar"; }, 1600);
      } catch {
        showToast("No se pudo copiar");
      }
    });
  });
}

// 6.6 Calendario y tarjetas de eventos
function renderEventoCard(e) {
  return `
    <div class="item-card">
      <div class="item-top">
        <div class="item-title">${esc(e.titulo)}</div>
        <span class="tag ${e.origen === "moodle" ? "tag-aviso" : ""}">${e.origen === "moodle" ? "Moodle .ics" : esc(e.tipo)}</span>
      </div>
      <div class="item-meta">
        <span class="tag">${esc(e.modulo_id || "DAW")}</span>
        <span>${formatShortDate(e.fecha_hora)}</span>
        <span>· ${formatCountdown(e.fecha_hora)}</span>
      </div>
    </div>
  `;
}

function renderCalendario() {
  const evs = getAllUpcomingEvents();
  $("cal-list").innerHTML = evs.length
    ? evs.map(renderEventoCard).join("")
    : `<div class="card" style="font-size:13px;color:var(--muted);">No hay fechas próximas. Pulsa <strong>+ Evento</strong> o conecta tu .ics en Ajustes.</div>`;
}

// 6.7 Ajustes
function renderAjustes() {
  $("input-moodle-ics").value = state.perfil?.moodle_ics_url || "";
  $("user-info-label").textContent = `Conectado como @${state.perfil?.github_user || state.perfil?.nombre || "alumno"}`;

  $("ajustes-matricula-list").innerHTML = state.modulos.map((m) => {
    const mat = state.matriculas.get(m.id);
    return `
      <div class="mat-item">
        <label class="mat-check">
          <input type="checkbox" data-mat-mod="${esc(m.id)}" ${mat ? "checked" : ""}>
          <span>${esc(m.id)} · ${esc(m.nombre)} (${m.curso}.º)</span>
        </label>
        <input type="url" data-nb-input="${esc(m.id)}" value="${esc(mat?.notebooklm_personal_url || "")}" placeholder="URL de tu NotebookLM (opcional)">
      </div>
    `;
  }).join("");
}


/* ==========================================================================
   7. ACCIONES Y ESCRITURA EN SERVIDOR
   ========================================================================== */

// 7.1 Modal Aportar / Editar Recurso, Aviso o Guía (y Borrar)
function syncAportarModalFields() {
  const isGuia = $("ap-tipo")?.value === "guia";
  const notaEl = $("ap-nota");
  if (!notaEl) return;
  notaEl.rows = isGuia ? 8 : 3;
  notaEl.placeholder = isGuia
    ? "## Pasos\n1. Instala...\n\n```bash\nnpm run dev\n```"
    : "Detalles rápidos...";
  if ($("ap-nota-label")) {
    $("ap-nota-label").textContent = isGuia ? "Contenido de la guía (acepta Markdown)" : "Nota extra (opcional)";
  }
  $("ap-md-hint")?.classList.toggle("hidden", !isGuia);
}

function openModalAportar(recurso = null) {
  const isEdit = Boolean(recurso && recurso.id);
  state.editingRecursoId = isEdit ? recurso.id : null;

  const opts = [`<option value="">General / Comunidad</option>`].concat(
    state.modulos.map((m) => `<option value="${esc(m.id)}">${esc(m.id)} · ${esc(m.nombre)}</option>`)
  );
  $("ap-modulo").innerHTML = opts.join("");

  if (isEdit) {
    $("modal-aportar-title").textContent = "Editar aporte";
    $("btn-submit-aportar").textContent = "Guardar cambios";
    $("ap-modulo").value = recurso.modulo_id || "";
    $("ap-tipo").value = recurso.tipo || "aviso";
    $("ap-ut").value = recurso.ut || "";
    $("ap-titulo").value = recurso.titulo || "";
    $("ap-url").value = recurso.url || "";
    $("ap-nota").value = recurso.nota || "";
  } else {
    $("modal-aportar-title").textContent = "Aportar a la comunidad";
    $("btn-submit-aportar").textContent = "Publicar";
    $("ap-modulo").value = state.currentModuloId || (state.comModFilter !== "TODOS" && state.comModFilter !== "GENERAL" ? state.comModFilter : "");
    $("ap-tipo").value = state.currentView === "comunidad" && state.currentComTab === "guias" ? "guia" : "aviso";
    $("ap-ut").value = state.currentView === "modulo" && state.currentUtFilter !== "TODAS" ? state.currentUtFilter : "";
    $("ap-titulo").value = "";
    $("ap-url").value = "";
    $("ap-nota").value = "";
  }

  syncAportarModalFields();
  $("modal-aportar").classList.remove("hidden");
}

async function submitAportar(e) {
  e.preventDefault();
  const basePayload = {
    modulo_id: $("ap-modulo").value || null,
    tipo: $("ap-tipo").value,
    ut: $("ap-ut").value.trim().toUpperCase() || null,
    titulo: $("ap-titulo").value.trim(),
    url: $("ap-url").value.trim() || null,
    nota: $("ap-nota").value.trim() || null
  };

  let error;
  if (state.editingRecursoId) {
    ({ error } = await sb
      .from("recursos")
      .update({ ...basePayload, editado_en: new Date().toISOString() })
      .eq("id", state.editingRecursoId));
  } else {
    ({ error } = await sb.from("recursos").insert({
      ...basePayload,
      autor_id: state.user.id,
      autor_nombre: state.perfil?.github_user || state.perfil?.nombre || "Compañero"
    }));
  }

  if (error) return showToast("Error al guardar: " + error.message);

  const wasEdit = Boolean(state.editingRecursoId);
  state.editingRecursoId = null;
  $("modal-aportar").classList.add("hidden");
  showToast(wasEdit ? "Cambios guardados" : "¡Aporte publicado!");

  await loadAppData();
  renderAll();
  if (state.currentView === "articulo" && state.currentArticuloId) {
    renderArticulo();
  } else if (state.currentView === "modulo" && state.currentModuloId) {
    renderModuloDetalle(state.modulos.find((m) => m.id === state.currentModuloId));
  }
}

async function deleteRecurso(id) {
  if (!confirm("¿Seguro que quieres borrar esta entrada?")) return;
  const { error } = await sb.from("recursos").delete().eq("id", id);
  if (error) return showToast("Error al borrar: " + error.message);

  showToast("Entrada borrada");
  state.currentArticuloId = null;
  await loadAppData();
  renderAll();
  const dest = state.prevViewBeforeArticulo === "modulo" && state.currentModuloId ? "modulo" : "comunidad";
  switchView(dest);
  if (dest === "modulo") {
    const mod = state.modulos.find((m) => m.id === state.currentModuloId);
    if (mod) renderModuloDetalle(mod);
  }
}

// 7.2 Modal Añadir Evento
function openModalEvento() {
  $("ev-modulo").innerHTML = state.modulos
    .map((m) => `<option value="${esc(m.id)}">${esc(m.id)} · ${esc(m.nombre)}</option>`)
    .join("");
  if (state.currentModuloId) $("ev-modulo").value = state.currentModuloId;
  $("ev-titulo").value = "";
  $("ev-fecha").value = "";
  $("modal-evento").classList.remove("hidden");
}

async function submitEvento(e) {
  e.preventDefault();
  const fechaLocal = $("ev-fecha").value;
  if (!fechaLocal) return;

  const { error } = await sb.from("eventos").insert({
    modulo_id: $("ev-modulo").value,
    tipo: $("ev-tipo").value,
    titulo: $("ev-titulo").value.trim(),
    fecha_hora: new Date(fechaLocal).toISOString(),
    autor_id: state.user.id,
    autor_nombre: state.perfil?.github_user || "Compañero"
  });

  if (error) return showToast("Error al guardar evento");
  $("modal-evento").classList.add("hidden");
  showToast("Fecha añadida al calendario");
  await loadAppData();
  renderAll();
}

// 7.3 Sincronización Moodle .ics y Matrícula
async function saveMoodleIcs() {
  const url = $("input-moodle-ics").value.trim();
  await sb.from("perfiles").update({ moodle_ics_url: url || null }).eq("id", state.user.id);
  state.perfil.moodle_ics_url = url || null;
  if (!url) {
    state.moodleEventos = [];
    $("ics-status-dot").classList.remove("ok");
    $("ics-feedback").textContent = "Enlace eliminado.";
    renderAll();
    return;
  }
  await syncMoodleIcs(true);
}

async function syncMoodleIcs(notify) {
  const url = state.perfil?.moodle_ics_url;
  if (!url) {
    if (notify) {
      showToast("Pega primero tu enlace .ics en Ajustes");
      switchView("ajustes");
    }
    return;
  }
  try {
    const res = await fetch(`/api/moodle?url=${encodeURIComponent(url)}`);
    const data = await res.json();
    if (!data.ok) {
      $("ics-status-dot").classList.remove("ok");
      $("ics-feedback").textContent = data.error || "Error al leer .ics";
      if (notify) showToast(data.error || "Error sincronizando .ics");
      return;
    }
    state.moodleEventos = data.eventos || [];
    const misIds = new Set(state.matriculas.keys());
    const conocidosIds = new Set(state.modulos.map((m) => m.id));
    const visibles = state.moodleEventos.filter((e) => isMoodleEventoVisible(e, misIds, conocidosIds)).length;

    $("ics-status-dot").classList.add("ok");
    $("ics-feedback").textContent = `Sincronizado: ${visibles} eventos de tu matrícula (${state.moodleEventos.length} en total).`;
    if (notify) showToast(`Moodle sincronizado (${visibles} fechas de tu matrícula)`);
    renderInicio();
    renderCalendario();
    if (state.currentView === "modulo" && state.currentModuloId) {
      renderModuloDetalle(state.modulos.find((m) => m.id === state.currentModuloId));
    }
  } catch {
    if (notify) showToast("No se pudo conectar con Moodle");
  }
}

async function saveAjustesMatricula() {
  const checks = [...document.querySelectorAll("[data-mat-mod]")];
  const seleccionadas = checks.filter((c) => c.checked).map((c) => ({
    usuario_id: state.user.id,
    modulo_id: c.dataset.matMod,
    notebooklm_personal_url: document.querySelector(`[data-nb-input="${c.dataset.matMod}"]`)?.value.trim() || null
  }));

  if (seleccionadas.length === 0) return showToast("Deja al menos un módulo marcado");

  await sb.from("matriculas").delete().eq("usuario_id", state.user.id);
  const { error } = await sb.from("matriculas").insert(seleccionadas);
  if (error) return showToast("Error guardando cambios");

  state.matriculas = new Map(seleccionadas.map((m) => [m.modulo_id, m]));
  showToast("Matrícula y cuadernos guardados");
  renderAll();
}
