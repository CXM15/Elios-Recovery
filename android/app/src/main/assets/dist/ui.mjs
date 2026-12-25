const THEME_KEY = "elios-ui-theme";
const root = document.documentElement;
const themeButtons = [...document.querySelectorAll(".theme-btn")];
const darkMedia = window.matchMedia("(prefers-color-scheme: dark)");

function effectiveIsDark(mode) {
  return mode === "dark" || (mode === "auto" && darkMedia.matches);
}

function applyTheme(mode, persist = true) {
  const valid = mode === "light" || mode === "dark" ? mode : "auto";
  root.setAttribute("data-theme", valid);
  for (const btn of themeButtons) {
    btn.setAttribute("aria-pressed", String(btn.dataset.themeValue === valid));
  }
  if (persist) {
    try { localStorage.setItem(THEME_KEY, valid); } catch {}
  }
  try {
    window.EliosAndroid?.onThemeChanged?.(valid, effectiveIsDark(valid));
  } catch {}
}

let savedTheme = "auto";
try {
  savedTheme = localStorage.getItem(THEME_KEY) || "auto";
} catch {}
applyTheme(savedTheme, false);

for (const btn of themeButtons) {
  btn.addEventListener("click", () => applyTheme(btn.dataset.themeValue));
}

darkMedia.addEventListener("change", () => {
  if (root.getAttribute("data-theme") === "auto") {
    applyTheme("auto", false);
  }
});

// Synchronized Portrait Dock & Landscape Split-View Navigation
const dockButtons = [...document.querySelectorAll(".dock-btn")];
const splitButtons = [...document.querySelectorAll(".seg-btn")];
const tabPanels = [...document.querySelectorAll(".tab-panel")];
const secondaryPanels = [...document.querySelectorAll(".secondary-grid > .tab-panel")];

function selectSplitTab(tabName) {
  const target = tabName === "withdraw" ? "withdraw" : "windows";
  for (const btn of splitButtons) {
    const active = btn.dataset.splitTab === target;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  }
  for (const panel of secondaryPanels) {
    panel.classList.toggle("is-split-active", panel.dataset.panel === target);
  }
  const scroller = document.querySelector(".secondary-grid");
  if (scroller) scroller.scrollTop = 0;
}

function selectTab(tabName) {
  for (const btn of dockButtons) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle("is-active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
  for (const panel of tabPanels) {
    panel.classList.toggle("is-active", panel.dataset.panel === tabName);
  }
  if (tabName === "windows" || tabName === "withdraw") {
    selectSplitTab(tabName);
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

for (const btn of dockButtons) {
  btn.addEventListener("click", () => selectTab(btn.dataset.tab));
}

for (const btn of splitButtons) {
  btn.addEventListener("click", () => {
    const target = btn.dataset.splitTab;
    selectSplitTab(target);
    // Keep portrait dock selection in sync if user rotates back
    for (const dBtn of dockButtons) {
      const active = dBtn.dataset.tab === target;
      dBtn.classList.toggle("is-active", active);
      if (active) dBtn.setAttribute("aria-current", "page");
      else dBtn.removeAttribute("aria-current");
    }
    for (const panel of tabPanels) {
      panel.classList.toggle("is-active", panel.dataset.panel === target);
    }
  });
}

// Expose safe inset updater for Android edge-to-edge WindowInsets
window.__eliosApplyInsets = (top, right, bottom, left) => {
  root.style.setProperty("--safe-top", top + "px");
  root.style.setProperty("--safe-right", right + "px");
  root.style.setProperty("--safe-bottom", bottom + "px");
  root.style.setProperty("--safe-left", left + "px");
};

// Native Android Foreground Local Server Bridge (Popover Sheet)
const bridge = window.EliosAndroid;
if (bridge && typeof bridge.toggleLocalServer === "function") {
  const toggleBtn = document.getElementById("bridge-toggle");
  const panel = document.getElementById("bridge-panel");
  const backdrop = document.getElementById("bridge-backdrop");
  const closeBtn = document.getElementById("bridge-close");
  const startBtn = document.getElementById("bridge-start");
  const copyBtn = document.getElementById("bridge-copy");
  const urlEl = document.getElementById("bridge-url");
  const badgeEl = document.getElementById("bridge-badge");
  const msgEl = document.getElementById("bridge-msg");

  toggleBtn.hidden = false;

  function setSheetOpen(open) {
    panel.hidden = !open;
    backdrop.hidden = !open;
    toggleBtn.setAttribute("aria-expanded", String(open));
    if (open) syncBridgeState();
  }

  function renderBridgeState(running, url, message = "") {
    const isOn = Boolean(running);
    urlEl.textContent = url || "http://127.0.0.1:8787/";
    badgeEl.textContent = isOn ? "运行中" : "未启动";
    badgeEl.dataset.active = String(isOn);
    toggleBtn.dataset.running = String(isOn);
    startBtn.textContent = isOn ? "停止服务" : "启动服务";
    copyBtn.disabled = !isOn;
    if (message) {
      msgEl.textContent = message;
    }
  }

  function syncBridgeState() {
    renderBridgeState(Boolean(bridge.isLocalServerRunning()), bridge.getLocalServerUrl());
  }

  window.__eliosOnBridgeStateChanged = (running, url, message) => {
    renderBridgeState(Boolean(running), url, message || "");
  };

  toggleBtn.addEventListener("click", () => setSheetOpen(panel.hidden));
  backdrop.addEventListener("click", () => setSheetOpen(false));
  closeBtn.addEventListener("click", () => setSheetOpen(false));
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) setSheetOpen(false);
  });

  startBtn.addEventListener("click", () => {
    const result = bridge.toggleLocalServer();
    if (result) msgEl.textContent = result;
  });

  copyBtn.addEventListener("click", () => {
    const url = bridge.getLocalServerUrl();
    bridge.copyToClipboard(url);
    msgEl.textContent = "已复制，请在 Rabby 浏览器粘贴打开。";
  });

  syncBridgeState();
}
