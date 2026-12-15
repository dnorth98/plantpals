import { renderLuxChart, renderMoistureChart } from "./charts.js";

const state = {
  user: null,
  household: null,
  households: [],
  devices: [],
  alerts: [],
  presets: [],
  lightProfiles: {},
  route: "plants",
  plantViewMode: "rooms",
  sensorFilter: "all",
  adminTab: "households",
  selectedRoom: null,
  selectedDeviceId: null,
  telemetryHours: 168,
  telemetry: [],
  luxEval: null,
  aiSuggestion: null,
};

const $ = (sel) => document.querySelector(sel);
const mainEl = $("#main-content");
const navEl = $("#primary-nav");
const adminNavTab = $("#nav-admin-tab");
const houseLabelEl = $("#household-label");
const houseSelectEl = $("#household-select");
const brandLink = $("#brand-link");
const logoutBtn = $("#logout-btn");
const alertBadgeEl = $("#nav-alert-badge");
const toastEl = $("#toast");

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.add("hidden"), 2800);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || data.error || `Request failed (${res.status})`);
  }
  return data;
}

function timeAgo(tsSec) {
  if (!tsSec) return "Never";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - Number(tsSec));
  if (diff < 60) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function statusBadge(dev) {
  const st = dev.health?.status || "ok";
  if (st === "thirsty") return `<span class="badge badge-danger">Needs Water</span>`;
  if (st === "low_battery") return `<span class="badge badge-warn">Low Battery</span>`;
  if (st === "offline") return `<span class="badge badge-warn">Offline</span>`;
  if (st === "unpaired") return `<span class="badge badge-info">Awaiting Sensor</span>`;
  return `<span class="badge badge-ok">Healthy</span>`;
}

function initTheme() {
  const saved = localStorage.getItem("plantpals_theme") || "light";
  document.documentElement.setAttribute("data-theme", saved);
  $("#theme-toggle").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("plantpals_theme", next);
  });
}

function setActiveNav(route) {
  state.route = route;
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.route === route);
  });
}

function renderTopbar() {
  if (!state.user) {
    navEl.classList.add("hidden");
    houseLabelEl.classList.add("hidden");
    houseSelectEl.classList.add("hidden");
    adminNavTab.classList.add("hidden");
    logoutBtn.classList.add("hidden");
    return;
  }
  navEl.classList.remove("hidden");
  logoutBtn.classList.remove("hidden");
  adminNavTab.classList.toggle("hidden", !state.user.is_site_admin);
  if (state.households.length === 1) {
    houseLabelEl.textContent = state.household?.name || state.households[0].name;
    houseLabelEl.classList.remove("hidden");
    houseSelectEl.classList.add("hidden");
  } else if (state.households.length > 1) {
    houseLabelEl.classList.add("hidden");
    houseSelectEl.classList.remove("hidden");
    houseSelectEl.innerHTML = state.households
      .map(
        (h) =>
          `<option value="${esc(h.tenant_id)}" ${h.tenant_id === state.household?.id ? "selected" : ""}>${esc(
            h.name
          )}</option>`
      )
      .join("");
  } else {
    houseLabelEl.classList.add("hidden");
    houseSelectEl.classList.add("hidden");
  }
  const activeCount = state.alerts.filter((a) => a.status === "active").length;
  alertBadgeEl.textContent = String(activeCount);
  alertBadgeEl.classList.toggle("hidden", activeCount === 0);
}

async function refreshData() {
  const [devRes, alertRes] = await Promise.all([api("/api/devices"), api("/api/alerts?status=all")]);
  state.devices = devRes.devices || [];
  state.alerts = alertRes.alerts || [];
  renderTopbar();
}

function renderAuthView(mode = "login", extra = {}) {
  renderTopbar();
  const urlParams = new URLSearchParams(window.location.search);
  const inviteToken = extra.inviteToken || urlParams.get("token") || "";

  if (mode === "invite") {
    mainEl.innerHTML = `
      <div class="card auth-card">
        <h2>Join ${esc(extra.household_name || "PlantPals Household")}</h2>
        <p style="color:var(--muted);font-size:14px;">
          <strong>${esc(extra.inviter_name || "Someone")}</strong> invited <strong>${esc(
      extra.email || ""
    )}</strong> as <strong>${esc(extra.role || "member")}</strong>.
        </p>
        <form id="invite-accept-form">
          ${
            extra.account_exists
              ? `<label>Your Existing Password</label><input id="inv-pw" type="password" required />`
              : `<label>Your Name</label><input id="inv-name" type="text" value="${esc(
                  extra.display_name || ""
                )}" required />
                 <label>Create Password (min 8 chars)</label><input id="inv-pw" type="password" minlength="8" required />`
          }
          <div class="btn-row">
            <button class="btn" type="submit">Accept Invite &amp; Join</button>
          </div>
        </form>
      </div>`;
    $("#invite-accept-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/invites/accept", {
          method: "POST",
          body: JSON.stringify({
            token: inviteToken,
            password: $("#inv-pw").value,
            display_name: $("#inv-name")?.value,
          }),
        });
        history.replaceState({}, "", "/");
        await boot();
        showToast("Welcome to the household!");
      } catch (err) {
        showToast(err.message);
      }
    });
    return;
  }

  if (mode === "reset") {
    mainEl.innerHTML = `
      <div class="card auth-card">
        <h2>Reset Password</h2>
        <form id="reset-form">
          <label>New Password (min 8 chars)</label>
          <input id="reset-pw" type="password" minlength="8" required />
          <div class="btn-row"><button class="btn" type="submit">Update Password</button></div>
        </form>
      </div>`;
    $("#reset-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/auth/reset-password", {
          method: "POST",
          body: JSON.stringify({ token: inviteToken, password: $("#reset-pw").value }),
        });
        history.replaceState({}, "", "/");
        showToast("Password updated. Please sign in.");
        renderAuthView("login");
      } catch (err) {
        showToast(err.message);
      }
    });
    return;
  }

  mainEl.innerHTML = `
    <div class="card auth-card">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
        <img src="/logo.svg" alt="" width="36" height="36" />
        <div>
          <h2 style="margin:0;">${mode === "signup" ? "Create Household" : "Sign In to PlantPals"}</h2>
          <div style="font-size:12px;color:var(--muted);">Hub-free Wi-Fi plant moisture &amp; light monitor</div>
        </div>
      </div>
      <form id="auth-form">
        ${
          mode === "signup"
            ? `<label>Your Name</label><input id="auth-name" type="text" placeholder="Alex" required />
               <label>Household Name</label><input id="auth-house" type="text" placeholder="Northside Apartment" required />`
            : ""
        }
        <label>Email</label>
        <input id="auth-email" type="email" autocomplete="email" required />
        <label>Password</label>
        <input id="auth-pw" type="password" autocomplete="${
          mode === "signup" ? "new-password" : "current-password"
        }" minlength="8" required />
        <div class="btn-row">
          <button class="btn" type="submit">${mode === "signup" ? "Create Account" : "Sign In"}</button>
          <button class="btn btn-secondary" type="button" id="toggle-auth-mode">
            ${mode === "signup" ? "Have an account? Sign In" : "New? Create Household"}
          </button>
        </div>
        <div id="resend-verify-wrap" class="hidden" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);font-size:13px;">
          <span style="color:var(--muted);">Need a new verification link?</span>
          <button type="button" class="btn btn-secondary btn-sm" id="resend-verify-btn" style="margin-left:6px;">Resend Email</button>
        </div>
      </form>
    </div>`;

  $("#toggle-auth-mode").addEventListener("click", () => {
    renderAuthView(mode === "signup" ? "login" : "signup");
  });

  $("#resend-verify-btn").addEventListener("click", async () => {
    const email = $("#auth-email").value.trim();
    if (!email) return showToast("Enter your email first");
    try {
      await api("/api/auth/resend-verification", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      showToast("Verification email sent! Check your inbox.");
    } catch (err) {
      showToast(err.message);
    }
  });

  $("#auth-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const endpoint = mode === "signup" ? "/api/auth/signup" : "/api/auth/login";
      const emailVal = $("#auth-email").value;
      const payload = {
        email: emailVal,
        password: $("#auth-pw").value,
        ...(mode === "signup"
          ? { display_name: $("#auth-name").value, household_name: $("#auth-house").value }
          : {}),
      };
      const res = await api(endpoint, { method: "POST", body: JSON.stringify(payload) });
      if (res.verification_required) {
        mainEl.innerHTML = `
          <div class="card auth-card" style="text-align:center;">
            <div style="font-size:36px;margin-bottom:8px;">📬</div>
            <h2 style="margin-top:0;">Check your inbox</h2>
            <p style="color:var(--muted);font-size:14px;">
              We sent a verification link to <strong>${esc(res.email || emailVal)}</strong>. Click the link in that email to activate your account.
            </p>
            <div class="btn-row" style="justify-content:center;">
              <button type="button" class="btn btn-secondary" id="inbox-resend-btn">Resend Email</button>
              <button type="button" class="btn" id="inbox-login-btn">Back to Sign In</button>
            </div>
          </div>`;
        $("#inbox-resend-btn").addEventListener("click", async () => {
          await api("/api/auth/resend-verification", {
            method: "POST",
            body: JSON.stringify({ email: res.email || emailVal }),
          });
          showToast("Verification email resent!");
        });
        $("#inbox-login-btn").addEventListener("click", () => renderAuthView("login"));
        return;
      }
      await boot();
    } catch (err) {
      if (String(err.message || "").toLowerCase().includes("verify your email")) {
        $("#resend-verify-wrap")?.classList.remove("hidden");
      }
      showToast(err.message);
    }
  });
}

function roomIcon(roomName) {
  const r = String(roomName || "").toLowerCase();
  if (r.includes("living") || r.includes("lounge") || r.includes("family")) return "🛋️";
  if (r.includes("kitchen") || r.includes("dining")) return "🍳";
  if (r.includes("bed")) return "🛏️";
  if (r.includes("bath")) return "🚿";
  if (r.includes("office") || r.includes("study") || r.includes("desk")) return "💻";
  if (r.includes("balcon") || r.includes("patio") || r.includes("porch") || r.includes("deck")) return "🌤️";
  if (r.includes("sun")) return "☀️";
  if (r.includes("hall") || r.includes("entry")) return "🚪";
  return "🪴";
}

function getKnownRooms() {
  const defaults = ["Living Room", "Kitchen", "Bedroom", "Bathroom", "Home Office", "Sunroom", "Balcony"];
  const fromDevs = state.devices.map((d) => (d.room || "").trim()).filter(Boolean);
  return [...new Set([...fromDevs, ...defaults])];
}

function renderRoomDatalist() {
  return `<datalist id="room-suggestions">${getKnownRooms()
    .map((r) => `<option value="${esc(r)}"></option>`)
    .join("")}</datalist>`;
}

function isDeviceThirsty(d) {
  return (
    d.health?.status === "thirsty" ||
    (d.last_moisture_pct !== null && d.last_moisture_pct < d.moisture_alert_pct)
  );
}

function renderPlantCard(d, showRoomPill = true) {
  const mPct = d.last_moisture_pct !== null ? d.last_moisture_pct : 0;
  const isLow = d.last_moisture_pct !== null && d.last_moisture_pct < d.moisture_alert_pct;
  const luxText = d.last_lux !== null ? `${Math.round(d.last_lux)} lx` : "— lx";
  const battText = d.last_battery_pct !== null ? `${d.last_battery_pct}%` : "—";
  const avatar = d.photo_url ? `<img src="${esc(d.photo_url)}" alt="${esc(d.plant_name)}" />` : "🌿";
  const roomLabel = (d.room || "").trim() || "Other Plants";
  return `
    <div class="plant-card" data-dev-id="${esc(d.device_id)}">
      <div class="plant-head">
        <div class="plant-avatar">${avatar}</div>
        <div style="flex:1;min-width:0;">
          <h3 class="plant-title">${esc(d.plant_name)}</h3>
          <div class="plant-sub">
            ${showRoomPill ? `<span class="room-pill">📍 ${esc(roomLabel)}</span> ` : ""}
            ${d.is_satellite ? `<span class="room-pill">🌱 Sprout · Port ${d.probe_channel}</span> ` : ""}
            ${esc(d.species || "")}
          </div>
        </div>
        ${statusBadge(d)}
      </div>
      <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700;">
        <span>Soil Moisture</span>
        <span class="tabular">${d.last_moisture_pct !== null ? `${d.last_moisture_pct}%` : "—"}</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill ${isLow ? "low" : ""}" style="width:${Math.min(100, Math.max(0, mPct))}%"></div>
      </div>
      <div class="metrics-row tabular">
        <span>☀️ ${luxText}</span>
        <span>🔋 ${battText}</span>
        <span>⏱ ${timeAgo(d.last_seen)}</span>
      </div>
    </div>`;
}

function renderPlantsView() {
  setActiveNav("plants");
  const devs = state.devices;
  const activeAlerts = state.alerts.filter((a) => a.status === "active").length;
  const thirstyDevs = devs
    .filter(isDeviceThirsty)
    .sort((a, b) => (a.last_moisture_pct ?? 100) - (b.last_moisture_pct ?? 100));
  const thirstyCount = thirstyDevs.length;

  const kpis = `
    <div class="kpi-grid">
      <button type="button" class="kpi-box clickable ${state.plantViewMode === "all" ? "active-kpi" : ""}" id="kpi-plants-btn">
        <div class="kpi-val">${devs.length}</div>
        <div class="kpi-lbl">Plants</div>
      </button>
      <button type="button" class="kpi-box clickable ${thirstyCount > 0 ? "thirsty-alert" : ""} ${
    state.plantViewMode === "thirsty" ? "active-kpi" : ""
  }" id="kpi-thirsty-btn">
        <div class="kpi-val">${thirstyCount}</div>
        <div class="kpi-lbl">Thirsty</div>
      </button>
      <button type="button" class="kpi-box clickable" id="kpi-alerts-btn">
        <div class="kpi-val">${activeAlerts}</div>
        <div class="kpi-lbl">Alerts</div>
      </button>
    </div>`;

  if (devs.length === 0) {
    mainEl.innerHTML = `${kpis}
      <div class="card" style="text-align:center;padding:32px 18px;">
        <div style="font-size:36px;margin-bottom:8px;">🌱</div>
        <h3 style="margin:0 0 6px;">No plants monitored yet</h3>
        <p style="color:var(--muted);font-size:14px;margin:0 0 16px;">
          Claim a new PlantPal sensor or load 3 demo plants with 7 days of telemetry to explore the dashboard.
        </p>
        <div class="btn-row" style="justify-content:center;">
          <button class="btn" id="empty-claim-btn">Claim Sensor</button>
          <button class="btn btn-secondary" id="empty-demo-btn">Load Demo Plants</button>
        </div>
      </div>`;
    $("#empty-claim-btn").addEventListener("click", () => renderClaimView());
    $("#empty-demo-btn").addEventListener("click", async () => {
      await api("/api/demo/seed", { method: "POST" });
      await refreshData();
      renderPlantsView();
      showToast("Demo plants loaded!");
    });
    $("#kpi-alerts-btn").addEventListener("click", () => renderAlertsView());
    return;
  }

  const tabs = `
    <div class="view-tabs" role="tablist">
      <button type="button" class="view-tab ${state.plantViewMode === "rooms" ? "active" : ""}" data-mode="rooms">Rooms</button>
      <button type="button" class="view-tab ${state.plantViewMode === "all" ? "active" : ""}" data-mode="all">All Plants (${devs.length})</button>
      <button type="button" class="view-tab ${state.plantViewMode === "thirsty" ? "active" : ""}" data-mode="thirsty">Thirsty (${thirstyCount})</button>
    </div>`;

  let bodyHtml = "";

  if (state.plantViewMode === "thirsty") {
    if (thirstyDevs.length === 0) {
      bodyHtml = `
        <div class="card" style="text-align:center;padding:28px 18px;">
          <div style="font-size:32px;margin-bottom:6px;">💧</div>
          <h3 style="margin:0 0 6px;">All your plants are happy and hydrated!</h3>
          <p style="color:var(--muted);font-size:13px;margin:0 0 14px;">None of your plants are below their watering threshold.</p>
          <button type="button" class="btn btn-secondary btn-sm" id="back-rooms-empty-btn">Back to Rooms</button>
        </div>`;
    } else {
      bodyHtml = `
        <div style="font-size:13px;color:var(--muted);margin-bottom:10px;font-weight:600;">
          Thirsty plants across all rooms (driest first):
        </div>
        <div class="plant-grid">${thirstyDevs.map((d) => renderPlantCard(d, true)).join("")}</div>`;
    }
  } else if (state.plantViewMode === "all") {
    bodyHtml = `<div class="plant-grid">${devs.map((d) => renderPlantCard(d, true)).join("")}</div>`;
  } else {
    // Rooms mode
    const roomMap = new Map();
    for (const d of devs) {
      const rName = (d.room || "").trim() || "Other Plants";
      if (!roomMap.has(rName)) roomMap.set(rName, []);
      roomMap.get(rName).push(d);
    }

    if (state.selectedRoom && roomMap.has(state.selectedRoom)) {
      const roomDevs = roomMap.get(state.selectedRoom);
      bodyHtml = `
        <div class="btn-row" style="margin-top:0;margin-bottom:12px;align-items:center;">
          <button type="button" class="btn btn-secondary btn-sm" id="back-all-rooms-btn">&larr; All Rooms</button>
          <strong style="font-size:16px;">${roomIcon(state.selectedRoom)} ${esc(state.selectedRoom)}</strong>
          <span style="font-size:12px;color:var(--muted);">(${roomDevs.length} plant${roomDevs.length === 1 ? "" : "s"})</span>
        </div>
        <div class="plant-grid">${roomDevs.map((d) => renderPlantCard(d, false)).join("")}</div>`;
    } else {
      state.selectedRoom = null;
      const roomsSorted = [...roomMap.entries()].sort((a, b) => {
        const aThirsty = a[1].filter(isDeviceThirsty).length;
        const bThirsty = b[1].filter(isDeviceThirsty).length;
        if (bThirsty !== aThirsty) return bThirsty - aThirsty;
        return a[0].localeCompare(b[0]);
      });

      const roomCards = roomsSorted
        .map(([rName, rDevs]) => {
          const rThirsty = rDevs.filter(isDeviceThirsty).length;
          const chips = rDevs
            .map((d) => {
              const t = isDeviceThirsty(d);
              const pct = d.last_moisture_pct !== null ? `${d.last_moisture_pct}%` : "—";
              return `<span class="room-chip ${t ? "thirsty" : ""}">${esc(d.plant_name)} · ${pct}</span>`;
            })
            .join("");
          return `
            <div class="room-card" data-room="${esc(rName)}">
              <div class="room-head">
                <div class="room-icon">${roomIcon(rName)}</div>
                <div style="flex:1;min-width:0;">
                  <h3 class="plant-title">${esc(rName)}</h3>
                  <div class="plant-sub">${rDevs.length} plant${rDevs.length === 1 ? "" : "s"}</div>
                </div>
                ${
                  rThirsty > 0
                    ? `<span class="badge badge-danger">${rThirsty} Thirsty</span>`
                    : `<span class="badge badge-ok">All Happy</span>`
                }
              </div>
              <div class="room-chips">${chips}</div>
            </div>`;
        })
        .join("");
      bodyHtml = `<div class="room-grid">${roomCards}</div>`;
    }
  }

  mainEl.innerHTML = `${kpis}${tabs}${bodyHtml}`;

  $("#kpi-plants-btn").addEventListener("click", () => {
    state.plantViewMode = "all";
    state.selectedRoom = null;
    renderPlantsView();
  });
  $("#kpi-thirsty-btn").addEventListener("click", () => {
    state.plantViewMode = "thirsty";
    state.selectedRoom = null;
    renderPlantsView();
  });
  $("#kpi-alerts-btn").addEventListener("click", () => renderAlertsView());

  document.querySelectorAll(".view-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.plantViewMode = btn.dataset.mode;
      state.selectedRoom = null;
      renderPlantsView();
    });
  });

  $("#back-all-rooms-btn")?.addEventListener("click", () => {
    state.selectedRoom = null;
    renderPlantsView();
  });
  $("#back-rooms-empty-btn")?.addEventListener("click", () => {
    state.plantViewMode = "rooms";
    state.selectedRoom = null;
    renderPlantsView();
  });

  document.querySelectorAll(".room-card").forEach((el) => {
    el.addEventListener("click", () => {
      state.selectedRoom = el.dataset.room;
      renderPlantsView();
    });
  });

  document.querySelectorAll(".plant-card").forEach((el) => {
    el.addEventListener("click", () => renderDeviceDetail(el.dataset.devId));
  });
}

async function renderDeviceDetail(deviceId) {
  state.selectedDeviceId = deviceId;
  mainEl.innerHTML = `<div class="loading-state">Loading plant telemetry...</div>`;
  try {
    const [detailRes, telRes] = await Promise.all([
      api(`/api/devices/${encodeURIComponent(deviceId)}`),
      api(`/api/devices/${encodeURIComponent(deviceId)}/telemetry?hours=${state.telemetryHours}`),
    ]);
    const dev = detailRes.device;
    state.telemetry = telRes.readings || [];
    state.luxEval = telRes.lux_evaluation;

    const luxBadge =
      state.luxEval?.status === "optimal"
        ? `<span class="badge badge-ok">Light Optimal</span>`
        : state.luxEval?.status === "too_dark"
        ? `<span class="badge badge-warn">Too Dark</span>`
        : state.luxEval?.status === "too_bright"
        ? `<span class="badge badge-warn">Too Bright</span>`
        : `<span class="badge badge-info">No Light Data</span>`;

    const backLabel =
      state.plantViewMode === "thirsty"
        ? "&larr; Thirsty Plants"
        : state.plantViewMode === "rooms" && state.selectedRoom
        ? `&larr; ${esc(state.selectedRoom)}`
        : "&larr; All Plants";

    mainEl.innerHTML = `
      ${renderRoomDatalist()}
      <div class="btn-row" style="margin-top:0;margin-bottom:12px;">
        <button class="btn btn-secondary btn-sm" id="back-plants-btn">${backLabel}</button>
        <button class="btn btn-secondary btn-sm" id="sim-reading-btn">Simulate Reading</button>
        <button class="btn btn-sm" id="sim-water-btn">Simulate Watering</button>
      </div>

      <div class="card">
        <div class="plant-head">
          <div class="plant-avatar">${
            dev.photo_url ? `<img src="${esc(dev.photo_url)}" alt="" />` : "🌿"
          }</div>
          <div style="flex:1;">
            <h2 style="margin:0;">${esc(dev.plant_name)}</h2>
            <div class="plant-sub">${esc(dev.species || "Houseplant")} · ${esc(
      dev.room || "Unassigned Room"
    )}</div>
            ${
              dev.is_satellite && detailRes.parent_device
                ? `<div style="margin-top:4px;"><button type="button" class="room-pill" id="jump-parent-btn" style="cursor:pointer;border:1px solid var(--border);">🌱 Sprout (Port ${dev.probe_channel} on ${esc(
                    detailRes.parent_device.plant_name
                  )})</button></div>`
                : ""
            }
          </div>
          ${statusBadge(dev)}
        </div>
        <div class="metrics-row tabular" style="font-size:13px;">
          <span>💧 Moisture: <strong>${dev.last_moisture_pct ?? "—"}%</strong></span>
          <span>☀️ Light: <strong>${dev.last_lux ?? "—"} lx</strong> ${luxBadge}</span>
          <span>🔋 Battery: <strong>${dev.last_battery_pct ?? "—"}%</strong></span>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <h3 style="margin:0;">Moisture &amp; Light History</h3>
          <select id="hours-select" style="width:auto;padding:5px 10px;">
            <option value="24" ${state.telemetryHours === 24 ? "selected" : ""}>24h</option>
            <option value="168" ${state.telemetryHours === 168 ? "selected" : ""}>7d</option>
            <option value="720" ${state.telemetryHours === 720 ? "selected" : ""}>30d</option>
          </select>
        </div>
        <div class="chart-wrap">${renderMoistureChart(state.telemetry, dev.moisture_alert_pct)}</div>
        <div class="chart-wrap" style="margin-top:10px;">${renderLuxChart(
          state.telemetry,
          dev.lux_min,
          dev.lux_max
        )}</div>
      </div>

      ${
        dev.child_capable
          ? `
      <div class="card">
        <h3 style="margin-top:0;">Attached Sprouts (${detailRes.child_probes?.length || 0}/${Math.max(1, (dev.max_probes || 4) - 1)} ports used)</h3>
        <p style="font-size:13px;color:var(--muted);margin-top:0;">
          Plug in up to ${Math.max(1, (dev.max_probes || 4) - 1)} Sprout probes to monitor neighboring plants from this PlantPal.
        </p>
        <div class="table-list" style="margin-bottom:12px;">
          ${
            (detailRes.child_probes || [])
              .map(
                (c) => `
              <div class="list-row" style="cursor:pointer;" data-sat-id="${esc(c.device_id)}">
                <div><strong>🌱 Port ${c.probe_channel}: ${esc(c.plant_name)}</strong> <span style="color:var(--muted);">(${
                  c.last_moisture_pct !== null ? `${c.last_moisture_pct}%` : "—"
                })</span></div>
                <span class="badge badge-ok">Open &rarr;</span>
              </div>`
              )
              .join("") || `<div style="font-size:13px;color:var(--muted);">No Sprouts attached yet.</div>`
          }
        </div>
        <form id="add-probe-form">
          <div class="form-grid">
            <div><label>Port (2–${dev.max_probes || 4})</label><input id="sat-ch" type="number" min="2" max="${dev.max_probes || 4}" value="${
              Math.min(dev.max_probes || 4, (detailRes.child_probes?.length || 0) + 2)
            }" required /></div>
            <div><label>Plant Name</label><input id="sat-name" placeholder="Neighboring Pothos" required /></div>
          </div>
          <div class="btn-row"><button class="btn btn-secondary btn-sm" type="submit">Add Sprout</button></div>
        </form>
      </div>`
          : !dev.is_satellite
          ? `<div class="card" style="font-size:13px;color:var(--muted);">📡 <strong>Standalone Sensor:</strong> Single-plant unit (no child probe ports).</div>`
          : ""
      }

      <div class="card">
        <h3 style="margin-top:0;">Photo &amp; AI Auto-Configure</h3>
        <input id="detail-photo-input" type="file" accept="image/jpeg,image/png,image/webp" />
        <div id="ai-suggestion-box" style="margin-top:10px;"></div>
      </div>

      <div class="card">
        <h3 style="margin-top:0;">Plant Care &amp; Settings</h3>
        <form id="edit-device-form">
          <div class="form-grid">
            <div><label>Plant Name</label><input id="ed-name" value="${esc(dev.plant_name)}" required /></div>
            <div><label>Room / Location</label><input id="ed-room" list="room-suggestions" value="${esc(
              dev.room
            )}" placeholder="Living Room" /></div>
            <div><label>Plant Type / Species</label><input id="ed-species" value="${esc(dev.species)}" /></div>
            <div><label>Light Preference</label>
              <select id="ed-light">
                ${["low", "indirect", "bright_indirect", "bright_direct"]
                  .map(
                    (k) =>
                      `<option value="${k}" ${dev.light_profile === k ? "selected" : ""}>${esc(
                        state.lightProfiles[k]?.label || k
                      )}</option>`
                  )
                  .join("")}
              </select>
            </div>
          </div>

          <label>Remind me to water below: <strong id="ed-alert-val">${dev.moisture_alert_pct}%</strong></label>
          <div class="range-row">
            <span style="font-size:12px;color:var(--muted);">10%</span>
            <input id="ed-alert" type="range" min="10" max="60" step="1" value="${dev.moisture_alert_pct}" />
            <span style="font-size:12px;color:var(--muted);">60%</span>
          </div>
          <div class="preset-pills">
            <button type="button" class="preset-pill ${dev.moisture_alert_pct <= 20 ? "active" : ""}" data-alert="15">🌵 Dry-loving (15%)</button>
            <button type="button" class="preset-pill ${
              dev.moisture_alert_pct > 20 && dev.moisture_alert_pct < 40 ? "active" : ""
            }" data-alert="30">🌿 Balanced (30%)</button>
            <button type="button" class="preset-pill ${dev.moisture_alert_pct >= 40 ? "active" : ""}" data-alert="45">💧 Moist-loving (45%)</button>
          </div>

          <label>Care Notes</label>
          <textarea id="ed-notes" rows="2">${esc(dev.notes)}</textarea>

          <div class="cal-guide" style="margin-top:14px;">
            <strong>Soil Sensor Calibration</strong><br/>
            If the moisture percentage feels off for your pot's soil, tap one of these when the soil is at its driest or right after watering:
            <div class="btn-row" style="margin-top:8px;">
              <button class="btn btn-secondary btn-sm" type="button" id="cal-dry-btn">🏜️ Soil is Dry Right Now</button>
              <button class="btn btn-secondary btn-sm" type="button" id="cal-wet-btn">💧 I Just Watered It</button>
            </div>
          </div>

          <details class="advanced-box">
            <summary>Advanced sensor settings</summary>
            <div style="font-size:12px;color:var(--muted);margin-top:8px;">
              Device ID: <code>${esc(dev.device_id)}</code> · Latest raw: <code>${
      dev.last_moisture_raw ?? "—"
    }</code> · Battery: <code>${dev.last_battery_mv ?? "—"} mV</code>
            </div>
            <div class="form-grid" style="margin-top:6px;">
              <div><label>Dry Raw (0% ADC)</label><input id="ed-dry" type="number" min="100" max="4095" value="${
                dev.dry_raw
              }" /></div>
              <div><label>Wet Raw (100% ADC)</label><input id="ed-wet" type="number" min="100" max="4095" value="${
                dev.wet_raw
              }" /></div>
              <div><label>Wake Interval (seconds)</label><input id="ed-sleep" type="number" min="300" max="86400" value="${
                dev.sleep_interval_sec
              }" /></div>
            </div>
            <div class="btn-row">
              <button class="btn btn-danger btn-sm" type="button" id="unclaim-btn">${
                dev.is_satellite ? "Remove Sprout" : "Unclaim Sensor"
              }</button>
            </div>
          </details>

          <div class="btn-row">
            <button class="btn" type="submit">Save Settings</button>
          </div>
        </form>
      </div>`;

    const alertSlider = $("#ed-alert");
    const alertValEl = $("#ed-alert-val");
    alertSlider.addEventListener("input", () => {
      alertValEl.textContent = `${alertSlider.value}%`;
      document.querySelectorAll(".preset-pill").forEach((p) => p.classList.remove("active"));
    });
    document.querySelectorAll(".preset-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        alertSlider.value = pill.dataset.alert;
        alertValEl.textContent = `${pill.dataset.alert}%`;
        document.querySelectorAll(".preset-pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
      });
    });

    $("#back-plants-btn").addEventListener("click", () => renderPlantsView());
    $("#jump-parent-btn")?.addEventListener("click", () => {
      if (detailRes.parent_device) renderDeviceDetail(detailRes.parent_device.device_id);
    });
    document.querySelectorAll("[data-sat-id]").forEach((el) => {
      el.addEventListener("click", () => renderDeviceDetail(el.dataset.satId));
    });
    $("#add-probe-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api(`/api/devices/${encodeURIComponent(deviceId)}/probes`, {
          method: "POST",
          body: JSON.stringify({
            channel: Number($("#sat-ch").value),
            plant_name: $("#sat-name").value,
          }),
        });
        await refreshData();
        renderDeviceDetail(deviceId);
        showToast("Sprout added");
      } catch (err) {
        showToast(err.message);
      }
    });
    $("#hours-select").addEventListener("change", (e) => {
      state.telemetryHours = Number(e.target.value);
      renderDeviceDetail(deviceId);
    });
    $("#sim-reading-btn").addEventListener("click", async () => {
      await api(`/api/devices/${encodeURIComponent(deviceId)}/simulate`, {
        method: "POST",
        body: JSON.stringify({ scenario: "normal" }),
      });
      await refreshData();
      renderDeviceDetail(deviceId);
      showToast("Simulated reading recorded");
    });
    $("#sim-water-btn").addEventListener("click", async () => {
      await api(`/api/devices/${encodeURIComponent(deviceId)}/simulate`, {
        method: "POST",
        body: JSON.stringify({ scenario: "watered" }),
      });
      await refreshData();
      renderDeviceDetail(deviceId);
      showToast("Simulated watering recorded");
    });
    $("#cal-dry-btn").addEventListener("click", async () => {
      try {
        await api(`/api/devices/${encodeURIComponent(deviceId)}/calibrate`, {
          method: "POST",
          body: JSON.stringify({ mode: "set_dry_from_latest" }),
        });
        renderDeviceDetail(deviceId);
        showToast("Dry baseline updated");
      } catch (err) {
        showToast(err.message);
      }
    });
    $("#cal-wet-btn").addEventListener("click", async () => {
      try {
        await api(`/api/devices/${encodeURIComponent(deviceId)}/calibrate`, {
          method: "POST",
          body: JSON.stringify({ mode: "set_wet_from_latest" }),
        });
        renderDeviceDetail(deviceId);
        showToast("Wet baseline updated");
      } catch (err) {
        showToast(err.message);
      }
    });
    $("#unclaim-btn").addEventListener("click", async () => {
      await api(`/api/devices/${encodeURIComponent(deviceId)}/unclaim`, { method: "POST" });
      await refreshData();
      renderPlantsView();
      showToast("Sensor unclaimed");
    });
    $("#edit-device-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      await api(`/api/devices/${encodeURIComponent(deviceId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          plant_name: $("#ed-name").value,
          room: $("#ed-room").value,
          species: $("#ed-species").value,
          moisture_alert_pct: Number($("#ed-alert").value),
          light_profile: $("#ed-light").value,
          sleep_interval_sec: Number($("#ed-sleep").value),
          dry_raw: Number($("#ed-dry").value),
          wet_raw: Number($("#ed-wet").value),
          notes: $("#ed-notes").value,
        }),
      });
      await refreshData();
      renderDeviceDetail(deviceId);
      showToast("Plant settings saved");
    });

    $("#detail-photo-input").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result || "");
        try {
          await api(`/api/devices/${encodeURIComponent(deviceId)}/photo`, {
            method: "PUT",
            body: JSON.stringify({ data_url: dataUrl }),
          });
          const aiRes = await api("/api/ai/identify-plant", {
            method: "POST",
            body: JSON.stringify({ image_data_url: dataUrl }),
          });
          const box = $("#ai-suggestion-box");
          if (aiRes.suggestion) {
            const s = aiRes.suggestion;
            box.innerHTML = `
              <div class="list-row">
                <div>
                  <strong>${esc(s.common_name)}</strong> (${esc(s.species)})<br/>
                  <span style="color:var(--muted);">Alert &lt; ${s.moisture_alert_pct}% · ${esc(
              s.light_profile
            )} · ${esc(s.care_notes)}</span>
                </div>
                <button class="btn btn-sm" id="apply-ai-btn" type="button">Apply</button>
              </div>`;
            $("#apply-ai-btn").addEventListener("click", () => {
              $("#ed-species").value = s.species;
              $("#ed-alert").value = s.moisture_alert_pct;
              $("#ed-light").value = s.light_profile;
              $("#ed-notes").value = s.care_notes;
              showToast("AI care settings applied — click Save Settings");
            });
          } else {
            box.innerHTML = `<div style="font-size:12px;color:var(--muted);">Photo saved. AI auto-recognition is not configured on this server.</div>`;
          }
        } catch (err) {
          showToast(err.message);
        }
      };
      reader.readAsDataURL(file);
    });
  } catch (err) {
    mainEl.innerHTML = `<div class="card">${esc(err.message)}</div>`;
  }
}

function renderClaimView() {
  setActiveNav("claim");
  const params = new URLSearchParams(window.location.search);
  const preDevId = params.get("device_id") || "";
  const preCode = params.get("claim_code") || "";

  mainEl.innerHTML = `
    <div class="card">
      <h2 style="margin-top:0;">Claim a PlantPal Sensor</h2>
      <p style="color:var(--muted);font-size:13px;">
        Enter the Device ID from your PlantPal-XXXX setup portal or sticker, or pick a plant preset below.
      </p>
      <form id="claim-form">
        <div class="form-grid">
          <div><label>Device ID (MAC / ID)</label><input id="cl-id" value="${esc(
            preDevId
          )}" placeholder="a4cf12fe8901" required /></div>
          <div><label>Claim Code (optional)</label><input id="cl-code" value="${esc(
            preCode
          )}" placeholder="From captive portal" /></div>
          <div><label>Plant Name</label><input id="cl-name" placeholder="Living Room Monstera" required /></div>
          <div><label>Room</label><input id="cl-room" list="room-suggestions" placeholder="Living Room" /></div>
        </div>
        <div style="font-size:12px;color:var(--muted);margin-top:6px;">Every PlantPal monitors 1 plant directly and supports up to 3 plug-in Sprout probes.</div>
        ${renderRoomDatalist()}
        <label>Plant Preset (Optional Auto-Config)</label>
        <select id="cl-preset">
          <option value="">-- Custom / Manual --</option>
          ${state.presets
            .map((p, idx) => `<option value="${idx}">${esc(p.common_name)} (${esc(p.species)})</option>`)
            .join("")}
        </select>
        <div class="btn-row">
          <button class="btn" type="submit">Claim Sensor</button>
        </div>
      </form>
    </div>`;

  $("#claim-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const presetIdx = $("#cl-preset").value;
    const preset = presetIdx !== "" ? state.presets[Number(presetIdx)] : null;
    try {
      const res = await api("/api/devices/claim", {
        method: "POST",
        body: JSON.stringify({
          device_id: $("#cl-id").value,
          claim_code: $("#cl-code").value || undefined,
          plant_name: $("#cl-name").value,
          room: $("#cl-room").value,
          hardware_type: "cluster",
          max_probes: 4,
          species: preset?.species,
          moisture_alert_pct: preset?.moisture_alert_pct,
          light_profile: preset?.light_profile,
          lux_min: preset?.lux_min,
          lux_max: preset?.lux_max,
          notes: preset?.care_notes,
        }),
      });
      await refreshData();
      showToast("Sensor claimed! Waiting for device bootstrap.");
      renderDeviceDetail(res.device.device_id);
    } catch (err) {
      showToast(err.message);
    }
  });
}

function renderSensorsView() {
  setActiveNav("sensors");
  const devs = state.devices;
  const pods = devs.filter((d) => !d.is_satellite);
  const sprouts = devs.filter((d) => d.is_satellite);
  const parentById = new Map(pods.map((p) => [p.device_id, p]));

  const filtered = devs.filter((d) => {
    if (state.sensorFilter === "pods") return !d.is_satellite;
    if (state.sensorFilter === "children") return d.is_satellite;
    if (state.sensorFilter === "low_battery") {
      return !d.is_satellite && d.last_battery_pct !== null && d.last_battery_pct < d.battery_alert_pct;
    }
    return true;
  });

  const tabs = `
    <div class="view-tabs" role="tablist">
      <button type="button" class="view-tab ${state.sensorFilter === "all" ? "active" : ""}" data-sfilter="all">All (${devs.length})</button>
      <button type="button" class="view-tab ${state.sensorFilter === "pods" ? "active" : ""}" data-sfilter="pods">PlantPals (${pods.length})</button>
      <button type="button" class="view-tab ${state.sensorFilter === "children" ? "active" : ""}" data-sfilter="children">Sprouts (${sprouts.length})</button>
      <button type="button" class="view-tab ${state.sensorFilter === "low_battery" ? "active" : ""}" data-sfilter="low_battery">Low Batt</button>
    </div>`;

  const summary = `
    <div style="font-size:12px;color:var(--muted);margin-bottom:12px;">
      ${pods.length} PlantPal${pods.length === 1 ? "" : "s"} · ${sprouts.length} Sprout${sprouts.length === 1 ? "" : "s"}
    </div>`;

  const cards = filtered
    .map((d) => {
      const maxSprouts = Math.max(1, (d.max_probes || 4) - 1);
      const capBadge = d.is_satellite
        ? `<span class="badge badge-info">🌱 Sprout · Port ${d.probe_channel}</span>`
        : d.child_capable
        ? `<span class="badge badge-ok">PlantPal (up to ${maxSprouts} Sprouts)</span>`
        : `<span class="badge" style="background:var(--surface-alt);color:var(--muted);">PlantPal (1 plant)</span>`;

      const battHtml = d.is_satellite
        ? `<span>⚡ Powered by <strong>${esc(parentById.get(d.parent_device_id)?.plant_name || d.parent_device_id)}</strong></span>`
        : `<span>🔋 Battery: <strong>${d.last_battery_pct !== null ? `${d.last_battery_pct}%` : "—"}</strong>${
            d.last_battery_mv ? ` (${d.last_battery_mv} mV)` : ""
          }</span>`;

      let childHtml = "";
      if (d.is_satellite) {
        const parent = parentById.get(d.parent_device_id);
        childHtml = `<div class="child-list">
          <span>Plugged into: <span class="sensor-id-tag">${esc(d.parent_device_id)}</span> (${esc(
          parent?.plant_name || "PlantPal"
        )}, Port ${d.probe_channel})</span>
        </div>`;
      } else if (d.child_capable) {
        const chips = (d.children || [])
          .map(
            (c) =>
              `<button type="button" class="room-chip" style="border:1px solid var(--border);cursor:pointer;" data-open-dev="${esc(
                c.device_id
              )}">Port ${c.probe_channel}: ${esc(c.plant_name)}</button>`
          )
          .join("");
        childHtml = `<div class="child-list">
          <span style="color:var(--muted);font-weight:600;">Sprouts (${d.child_count || 0}/${maxSprouts} ports):</span>
          ${chips || `<span style="color:var(--muted);">No Sprouts attached (${maxSprouts} ports free)</span>`}
        </div>`;
      }

      return `
        <div class="sensor-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="sensor-id-tag">${esc(d.device_id)}</span>
            <div style="display:flex;gap:6px;align-items:center;">
              ${capBadge}
              ${statusBadge(d)}
            </div>
          </div>
          <div class="sensor-meta-grid">
            <div>🌿 Plant: <button type="button" class="text-btn" style="padding:0;color:var(--primary-dark);font-weight:700;" data-open-dev="${esc(
              d.device_id
            )}">${esc(d.plant_name)}</button> · 📍 ${esc(d.room || "Unassigned")}</div>
            <div>${battHtml}</div>
            <div>⏱ Last seen: <strong>${timeAgo(d.last_seen)}</strong></div>
            <div>🧩 Firmware: <code>${esc(d.fw_version || "—")}</code></div>
          </div>
          ${childHtml}
        </div>`;
    })
    .join("");

  mainEl.innerHTML = `<h2 style="margin-top:0;">Sensors</h2>${tabs}${summary}${
    cards || `<div class="card"><div class="loading-state">No sensors match this filter.</div></div>`
  }`;

  document.querySelectorAll("[data-sfilter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.sensorFilter = btn.dataset.sfilter;
      renderSensorsView();
    });
  });
  document.querySelectorAll("[data-open-dev]").forEach((el) => {
    el.addEventListener("click", () => renderDeviceDetail(el.dataset.openDev));
  });
}

async function renderAdminView() {
  setActiveNav("admin");
  mainEl.innerHTML = `<div class="loading-state">Loading site admin overview...</div>`;
  try {
    const data = await api("/api/admin/overview");
    const t = data.totals || {};

    const kpis = `
      <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr);">
        <div class="kpi-box"><div class="kpi-val">${t.households ?? 0}</div><div class="kpi-lbl">Households</div></div>
        <div class="kpi-box"><div class="kpi-val">${t.users ?? 0}</div><div class="kpi-lbl">Users</div></div>
        <div class="kpi-box"><div class="kpi-val">${t.plantpals ?? 0}</div><div class="kpi-lbl">PlantPals</div></div>
        <div class="kpi-box"><div class="kpi-val">${t.sprouts ?? 0}</div><div class="kpi-lbl">Sprouts</div></div>
      </div>`;

    const tabs = `
      <div class="view-tabs" role="tablist">
        <button type="button" class="view-tab ${state.adminTab === "households" ? "active" : ""}" data-atab="households">Households (${
      data.households.length
    })</button>
        <button type="button" class="view-tab ${state.adminTab === "devices" ? "active" : ""}" data-atab="devices">All Sensors (${
      data.devices.length
    })</button>
      </div>`;

    let bodyHtml = "";
    if (state.adminTab === "households") {
      bodyHtml = data.households
        .map(
          (h) => `
          <div class="sensor-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div>
                <strong style="font-size:15px;">🏠 ${esc(h.name)}</strong>
                <span class="sensor-id-tag" style="margin-left:6px;">${esc(h.id)}</span>
              </div>
              <div style="display:flex;gap:6px;align-items:center;">
                <span class="badge badge-ok">${h.device_count} sensors</span>
                ${
                  h.active_alerts > 0
                    ? `<span class="badge badge-danger">${h.active_alerts} alerts</span>`
                    : ""
                }
                ${
                  h.id !== state.household?.id
                    ? `<button type="button" class="btn btn-danger btn-sm admin-del-house" data-hid="${esc(
                        h.id
                      )}" data-hname="${esc(h.name)}">Delete</button>`
                    : `<span class="badge badge-info">Active</span>`
                }
              </div>
            </div>
            <div class="child-list">
              ${h.members
                .map(
                  (m) =>
                    `<span class="room-chip">${esc(m.display_name)} (${esc(m.email)}) · ${esc(m.role)}</span>`
                )
                .join("")}
            </div>
          </div>`
        )
        .join("");
    } else {
      bodyHtml = data.devices
        .map(
          (d) => `
          <div class="sensor-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div>
                <span class="sensor-id-tag">${esc(d.device_id)}</span>
                <span class="room-pill" style="margin-left:6px;">🏠 ${esc(d.household_name)}</span>
              </div>
              <div style="display:flex;gap:6px;align-items:center;">
                ${
                  d.is_satellite
                    ? `<span class="badge badge-info">🌱 Sprout · Port ${d.probe_channel}</span>`
                    : `<span class="badge badge-ok">PlantPal</span>`
                }
                <button type="button" class="btn btn-danger btn-sm admin-del-dev" data-did="${esc(
                  d.device_id
                )}">Remove</button>
              </div>
            </div>
            <div class="sensor-meta-grid">
              <div>🌿 <strong>${esc(d.plant_name)}</strong> · 📍 ${esc(d.room || "Unassigned")}</div>
              <div>💧 Moisture: <strong>${d.last_moisture_pct ?? "—"}%</strong></div>
              <div>🔋 Battery: <strong>${d.last_battery_pct ?? "—"}%</strong></div>
              <div>⏱ ${timeAgo(d.last_seen)} · <code>${esc(d.fw_version || "—")}</code></div>
            </div>
          </div>`
        )
        .join("");
    }

    mainEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;">
        <h2 style="margin:0;">🛡️ Site Admin</h2>
        <button type="button" class="btn btn-secondary btn-sm" id="admin-back-plants">&larr; Back to Plants</button>
      </div>
      ${kpis}${tabs}${
      bodyHtml || `<div class="card"><div class="loading-state">Nothing found.</div></div>`
    }`;

    $("#admin-back-plants").addEventListener("click", () => {
      state.plantViewMode = "rooms";
      state.selectedRoom = null;
      renderPlantsView();
    });

    document.querySelectorAll("[data-atab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.adminTab = btn.dataset.atab;
        renderAdminView();
      });
    });
    document.querySelectorAll(".admin-del-house").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm(`Delete household "${btn.dataset.hname}" and all its data?`)) return;
        await api(`/api/admin/households/${encodeURIComponent(btn.dataset.hid)}`, { method: "DELETE" });
        showToast("Household deleted");
        renderAdminView();
      });
    });
    document.querySelectorAll(".admin-del-dev").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm(`Remove sensor ${btn.dataset.did}?`)) return;
        await api(`/api/admin/devices/${encodeURIComponent(btn.dataset.did)}`, { method: "DELETE" });
        showToast("Sensor removed");
        renderAdminView();
      });
    });
  } catch (err) {
    mainEl.innerHTML = `<div class="card">${esc(err.message)}</div>`;
  }
}

function renderAlertsView() {
  setActiveNav("alerts");
  const rows = state.alerts
    .map(
      (a) => `
      <div class="list-row">
        <div>
          <strong>${esc(a.plant_name || a.device_id)}</strong>
          <span class="badge ${a.severity === "critical" ? "badge-danger" : "badge-warn"}">${esc(a.status)}</span>
          <div style="color:var(--muted);margin-top:2px;">${esc(a.message)}</div>
        </div>
        ${
          a.status === "active"
            ? `<button class="btn btn-secondary btn-sm ack-btn" data-id="${esc(a.id)}">Acknowledge</button>`
            : ""
        }
      </div>`
    )
    .join("");

  mainEl.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <h2 style="margin:0;">Alerts</h2>
        <button class="btn btn-secondary btn-sm" id="eval-alerts-btn">Check Now</button>
      </div>
      <div class="table-list">${rows || `<div class="loading-state">No alerts — all plants look happy!</div>`}</div>
    </div>`;

  $("#eval-alerts-btn").addEventListener("click", async () => {
    await api("/api/alerts/evaluate", { method: "POST" });
    await refreshData();
    renderAlertsView();
    showToast("Alerts evaluated");
  });
  document.querySelectorAll(".ack-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/alerts/${encodeURIComponent(btn.dataset.id)}/acknowledge`, { method: "POST" });
      await refreshData();
      renderAlertsView();
    });
  });
}

async function renderHouseholdView() {
  setActiveNav("household");
  const data = await api("/api/household");
  const isAdmin = data.role === "owner" || data.role === "admin";

  mainEl.innerHTML = `
    <div class="card">
      <h2 style="margin-top:0;">${esc(data.household?.name || "Household")}</h2>
      <div style="font-size:13px;color:var(--muted);margin-bottom:12px;">Your role: <strong>${esc(
        data.role
      )}</strong></div>
      <h3 style="margin:12px 0 8px;">Members</h3>
      <div class="table-list">
        ${data.members
          .map(
            (m) => `
          <div class="list-row">
            <div><strong>${esc(m.display_name)}</strong> <span style="color:var(--muted);">(${esc(
              m.email
            )})</span></div>
            <span class="badge badge-ok">${esc(m.role)}</span>
          </div>`
          )
          .join("")}
      </div>
    </div>
    ${
      isAdmin
        ? `
      <div class="card">
        <h3 style="margin-top:0;">Invite Family or Housemates</h3>
        <form id="invite-form">
          <div class="form-grid">
            <div><label>Email</label><input id="inv-email" type="email" required /></div>
            <div><label>Role</label><select id="inv-role"><option value="member">Member</option><option value="admin">Admin</option></select></div>
          </div>
          <div class="btn-row"><button class="btn" type="submit">Send Invite</button></div>
        </form>
        <div id="invite-link-out" style="margin-top:10px;font-size:12px;"></div>
        <h4 style="margin:16px 0 8px;">Pending Invites</h4>
        <div class="table-list">
          ${
            data.invites
              .map(
                (i) => `
            <div class="list-row">
              <span>${esc(i.email)} (${esc(i.role)})</span>
              <button class="btn btn-danger btn-sm revoke-inv-btn" data-id="${esc(i.id)}">Revoke</button>
            </div>`
              )
              .join("") || `<div style="font-size:13px;color:var(--muted);">No pending invites.</div>`
          }
        </div>
      </div>`
        : ""
    }`;

  if (isAdmin) {
    $("#invite-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api("/api/household/invites", {
          method: "POST",
          body: JSON.stringify({ email: $("#inv-email").value, role: $("#inv-role").value }),
        });
        $("#invite-link-out").innerHTML = res.email_sent
          ? `Invite email sent!`
          : `Share this invite link: <input readonly value="${esc(res.invite_url)}" />`;
        showToast("Invite created");
      } catch (err) {
        showToast(err.message);
      }
    });
    document.querySelectorAll(".revoke-inv-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await api(`/api/household/invites/${encodeURIComponent(btn.dataset.id)}`, { method: "DELETE" });
        renderHouseholdView();
      });
    });
  }
}

async function boot() {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);

  if (path === "/verify" && params.get("token")) {
    mainEl.innerHTML = `<div class="loading-state">Verifying your email address...</div>`;
    try {
      await api("/api/auth/verify-email", {
        method: "POST",
        body: JSON.stringify({ token: params.get("token") }),
      });
      history.replaceState({}, "", "/");
      showToast("Email verified! Welcome to PlantPals.");
    } catch (err) {
      history.replaceState({}, "", "/");
      mainEl.innerHTML = `
        <div class="card auth-card" style="text-align:center;">
          <h2 style="margin-top:0;">Verification Failed</h2>
          <p style="color:var(--muted);font-size:14px;">${esc(err.message)}</p>
          <div class="btn-row" style="justify-content:center;">
            <button type="button" class="btn" id="verify-err-login">Back to Sign In</button>
          </div>
        </div>`;
      $("#verify-err-login").addEventListener("click", () => renderAuthView("login"));
      return;
    }
  }

  if (path === "/invite" && params.get("token")) {
    try {
      const info = await api(`/api/invites/peek?token=${encodeURIComponent(params.get("token"))}`);
      renderAuthView("invite", { ...info, inviteToken: params.get("token") });
      return;
    } catch (err) {
      showToast(err.message);
    }
  }

  if (path === "/reset" && params.get("token")) {
    renderAuthView("reset", { inviteToken: params.get("token") });
    return;
  }

  const status = await api("/api/auth/status");
  if (!status.authenticated) {
    state.user = null;
    renderAuthView("login");
    return;
  }

  state.user = status.user;
  state.household = status.household;
  state.households = status.households || [];

  const [presetsRes] = await Promise.all([api("/api/plant-presets"), refreshData()]);
  state.presets = presetsRes.presets || [];
  state.lightProfiles = presetsRes.light_profiles || {};

  if (path === "/claim" || params.get("device_id")) {
    renderClaimView();
  } else {
    renderPlantsView();
  }
}

document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    const r = btn.dataset.route;
    if (r === "plants") renderPlantsView();
    else if (r === "sensors") renderSensorsView();
    else if (r === "alerts") renderAlertsView();
    else if (r === "claim") renderClaimView();
    else if (r === "household") renderHouseholdView();
    else if (r === "admin") renderAdminView();
  });
});

brandLink.addEventListener("click", (e) => {
  e.preventDefault();
  if (!state.user) return;
  state.plantViewMode = "rooms";
  state.selectedRoom = null;
  renderPlantsView();
});

houseSelectEl.addEventListener("change", async (e) => {
  await api("/api/household/switch", {
    method: "POST",
    body: JSON.stringify({ tenant_id: e.target.value }),
  });
  await boot();
});

logoutBtn.addEventListener("click", async () => {
  await api("/api/auth/logout", { method: "POST" });
  state.user = null;
  renderAuthView("login");
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

initTheme();
boot().catch((err) => {
  mainEl.innerHTML = `<div class="card">Failed to load PlantPals: ${esc(err.message)}</div>`;
});
