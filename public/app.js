
/* ==========================================================================
   ÍNDICE DE LÓGICA - Víctimas del Diseño de Aplicaciones (app.js)
   ==========================================================================
   1.   CONFIGURACIÓN Y ESTADO GLOBAL
        1.1  Cliente Supabase
        1.2  Objeto state y selector rápido ($)

   2.   UTILIDADES GENERALES
        2.1  Seguridad (esc, safeUrl)
        2.2  UI helpers (showToast, showScreen)
        2.3  Formateo de fechas y cuentas atrás

   3.   ARRANQUE, PWA Y AUTENTICACIÓN
        3.1  Service Worker e instalación PWA
        3.2  Flujo de sesión (initAuth, onAuthenticated, loadAppData)

   4.   EVENTOS UI Y NAVEGACIÓN
        4.1  Registro de listeners (bindEvents)
        4.2  Cambio de vista (switchView)

   5.   HELPERS DE DATOS
        5.1  Módulos, eventos próximos, votos, progreso y NotebookLM

   6.   RENDERS DE VISTAS
        6.1  Orquestador y Onboarding
        6.2  Inicio (Hero, Siguiente, Exámenes con desplegable Top 7, Avisos y Módulos)
        6.3  Detalle de Módulo (Recursos, Checklist UTs y Fechas)
        6.4  Comunidad y sistema de votos (+1)
        6.5  Calendario y tarjetas de eventos
        6.6  Ajustes

   7.   ACCIONES Y ESCRITURA EN SERVIDOR
        7.1  Modal Aportar Recurso / Aviso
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
  currentComTab: "general",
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

// 2.2 UI helpers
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
  $("btn-header-profile").addEventListener("click", () => switchView("ajustes"));
  $("btn-back-inicio").addEventListener("click", () => switchView("inicio"));
  $("btn-sync-ics").addEventListener("click", () => syncMoodleIcs(true));

  // Desplegables de Inicio (7 próximas entregas / exámenes)
  const toggleEntregas = () => {
    state.expandEntregas = !state.expandEntregas;
    if (state.expandEntregas) state.expandExamenes = false;
    renderInicio();
  };
  $("hero-task-card").addEventListener("click", toggleEntregas);
  $("card-siguiente").addEventListener("click", toggleEntregas);
  $("card-examenes").addEventListener("click", () => {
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

  // Pestañas de comunidad
  $("com-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;
    state.currentComTab = btn.dataset.comtab;
    document.querySelectorAll("#com-tabs .tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    renderComunidad();
  });

  // Modales
  $("btn-fab-aportar").addEventListener("click", openModalAportar);
  $("btn-open-evento").addEventListener("click", openModalEvento);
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
  if (view !== "modulo") state.currentModuloId = null;
  ["inicio", "modulo", "comunidad", "calendario", "ajustes"].forEach((v) => {
    $("view-" + v).classList.toggle("hidden", v !== view);
  });
  document.querySelectorAll(".nav-btn[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === view);
  });
  if (view === "inicio") renderInicio();
  if (view === "comunidad") renderComunidad();
  if (view === "calendario") renderCalendario();
  if (view === "ajustes") renderAjustes();
}


/* ==========================================================================
   5. HELPERS DE DATOS
   ========================================================================== */

// 5.1 Módulos, eventos próximos, votos, progreso y NotebookLM
function getMisModulos() {
  return state.modulos.filter((m) => state.matriculas.has(m.id));
}

function getAllUpcomingEvents() {
  const misIds = new Set(state.matriculas.keys());
  const com = state.eventos.filter((e) => !e.modulo_id || misIds.has(e.modulo_id));
  const includeIcs = $("toggle-moodle-ics")?.checked ?? true;
  const all = includeIcs ? [...com, ...state.moodleEventos] : com;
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
              <span class="expand-row-main"><strong>${esc(ev.modulo_id \vert{}\vert{} "DAW")}</strong> · ${esc(ev.titulo)}</span>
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
    $("pill-aviso").onclick = () => (a.modulo_id ? openModulo(a.modulo_id) : switchView("comunidad"));
  } else {
    $("pill-aviso-text").textContent = "Sin avisos todavía. ¡Aporta el primero con +!";
    $("pill-aviso-votes").textContent = "";
    $("pill-aviso").onclick = openModalAportar;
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

  // Reset pestaña activa a Recursos
  document.querySelectorAll("#mod-tabs .tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.modtab === "recursos");
  });
  $("mod-tab-recursos").classList.
