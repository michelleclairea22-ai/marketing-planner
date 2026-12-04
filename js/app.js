import {
  apiDelete,
  apiList,
  apiMarkAllRead,
  apiMarkRead,
  apiPing,
  apiSetStatus,
  apiDeleteItems,
  apiUpsert,
  apiUpsertItems,
  cleanWebAppUrl,
} from "./api.js";
import {
  MAX_OCCURRENCES,
  REPEAT_OPTIONS,
  occurrenceDates,
  parseRepeat,
  planSave,
  repeatErrorText,
  repeatLabel,
  seriesTargets,
} from "./recur.js";
import { applyI18n, getLang, setLang, t } from "./i18n.js";
import { typeIcon } from "./icons.js";
import {
  BRANDS,
  TYPES,
  brandColor,
  esc,
  isSampleId,
  mergeItems,
  newId,
  normalizeItem,
  passFilter,
  sortForDay,
  sortForList,
  typeLabel,
  withoutSamples,
} from "./model.js";
import { buildNotifications, isUnread, unreadCount } from "./notify.js";
import {
  bindNotes,
  clearNotesCache,
  closeNoteEditor,
  handleNotesClick,
  hydrate,
  initNotes,
  noteEditorOpen,
  openNoteEditor,
  queueAllNotes,
  renderNotesView,
  syncNotes,
} from "./notes-ui.js";
import {
  clearLocalData,
  discardSampleQueue,
  isConfigured,
  loadItems,
  loadNotifEnabled,
  loadOutbox,
  loadSettings,
  loadTombs,
  purgeSampleData,
  saveItems,
  saveNotifEnabled,
  saveOutbox,
  saveSettings,
  saveTombs,
} from "./storage.js";
import {
  addDays,
  addMonths,
  formatDayHeading,
  formatListHeading,
  formatMonthTitle,
  formatShortDate,
  formatWeekTitle,
  monthMatrix,
  nowIsoKL,
  startOfWeek,
  todayISO,
  weekdaySun0,
  weekdays,
  weekdaysMon,
} from "./time.js";

const VIEWS = ["bulan", "senarai", "nota", "notis", "tetapan"];
const DESKTOP = window.matchMedia("(min-width: 1100px)");

const state = {
  view: null,
  items: [],
  settings: { webAppUrl: "", accessKey: "" },
  filters: { brand: "Semua", type: "Semua", status: "Semua", q: "" },
  cursor: "",
  selectedDate: "",
  today: "",
  mode: "demo",
  syncedAt: "",
  syncError: "",
  syncing: false,
  editing: null,
  confirmDelete: false,
  pendingForm: null,
  setPage: "",
  notifOn: true,
};

const REPEAT_ICON = `<svg class="rep-ic" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-label="${t("repeat.mark")}"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>`;

function repeatMark(item) {
  return item.seriesId ? `<span class="rep" title="${esc(repeatLabel(item.repeat) || t("repeat.mark"))}">${REPEAT_ICON}</span>` : "";
}

function configured() {
  return isConfigured(state.settings);
}

function isDesktop() {
  return DESKTOP.matches;
}

function refreshToday() {
  state.today = todayISO();
}

function parseHash() {
  const hash = location.hash.replace(/^#/, "").toLowerCase();
  return VIEWS.includes(hash) ? hash : "bulan";
}

function go(view) {
  if (!VIEWS.includes(view)) view = "bulan";
  if (parseHash() !== view) location.hash = view;
  else applyView(view);
}

function applyView(view) {
  if (view === "tetapan" && state.view !== "tetapan") state.setPage = "";
  const same = state.view === view && document.getElementById("view").dataset.current === view;
  state.view = view;
  updateChrome();
  if (!same) renderView({ force: true });
  renderDayPanel();
  renderBadges();
  if (isDesktop()) closeSheet();
}

function syncLabel() {
  if (state.mode === "syncing") return t("sync.syncing");
  if (state.mode === "pending") return t("sync.pending");
  if (state.mode === "error") return t("sync.error");
  if (state.mode === "synced") return state.syncedAt ? t("sync.syncedAt", { time: state.syncedAt.slice(11, 16) }) : t("sync.synced");
  return t("sync.demo");
}

function updateChrome() {
  refreshToday();
  document.body.dataset.view = state.view || "";
  document.body.dataset.mode = state.mode;
  const cal = state.view === "bulan" || state.view === "minggu" || state.view === "senarai";
  document.getElementById("pager").hidden = !cal;
  document.getElementById("btn-today").hidden = !cal;
  document.getElementById("btn-add").hidden = state.view === "nota";
  document.getElementById("filter-row").hidden = !cal;
  document.getElementById("segment").hidden = state.view === "tetapan" || state.view === "nota";
  document.getElementById("demo-banner").hidden = state.mode !== "demo";
  let title = "Content Planner";
  if (state.view === "bulan" || state.view === "senarai") title = formatMonthTitle(state.cursor);
  else if (state.view === "minggu") title = formatWeekTitle(state.cursor);
  else if (state.view === "notis") title = t("view.notis");
  else if (state.view === "nota") title = t("view.nota");
  else if (state.view === "tetapan") title = t("view.tetapan");
  document.getElementById("period-title").textContent = title;
  document.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.nav === state.view);
  });
  markFilterOptions("brand", state.filters.brand);
  markFilterOptions("type", state.filters.type);
  markFilterOptions("status", state.filters.status);
  syncFilterSelects();
  const label = syncLabel();
  document.querySelectorAll("[data-sync-label]").forEach((el) => {
    el.textContent = label;
  });
}

function renderBadges() {
  const count = state.notifOn ? unreadCount(state.items, state.today) : 0;
  for (const id of ["bell-badge", "nav-badge", "tab-badge"]) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.hidden = !state.notifOn || count <= 0;
    el.textContent = count > 99 ? "99+" : String(count);
  }
}

function visibleItems() {
  return state.items.filter((item) => passFilter(item, state.filters));
}

function chipHtml(item) {
  const done = item.status === "Siap" ? "is-done" : "";
  return `<button type="button" class="chip ${done}" data-open="${esc(item.id)}" style="--b:${brandColor(item.brand)}" title="${esc(item.title)}">
    <span class="dot"></span>
    <span class="ti">${typeIcon(item.type)}</span>
    <span class="tt">${esc(item.title)}</span>${repeatMark(item)}
  </button>`;
}

function itemRow(item, opts = {}) {
  const done = item.status === "Siap";
  const timeLabel = opts.showDate
    ? `${formatShortDate(item.date)}${item.time ? ` ${item.time}` : ""}`
    : (item.time || "–");
  return `<article class="row-item ${done ? "is-done" : ""} ${opts.showDate ? "is-dated" : ""}">
    <div class="row-time">${esc(timeLabel)}</div>
    <button type="button" class="row-open" data-open="${esc(item.id)}">
      <span class="row-title">${esc(item.title)}${repeatMark(item)}</span>
      ${item.notes ? `<p class="row-notes">${esc(item.notes)}</p>` : ""}
      <span class="badges">
        <span class="badge-soft"><i class="dot" style="background:${brandColor(item.brand)}"></i>${esc(item.brand)}</span>
        <span class="badge-soft">${typeIcon(item.type)} ${esc(typeLabel(item.type))}</span>
      </span>
    </button>
    <button type="button" class="status-btn ${done ? "is-done" : ""}" data-toggle="${esc(item.id)}" aria-pressed="${done}">${done ? t("status.Siap") : t("status.Belum")}</button>
  </article>`;
}

function renderMonth() {
  const days = monthMatrix(state.cursor);
  const weeks = days.length / 7;
  const monthPrefix = state.cursor.slice(0, 7);
  const items = visibleItems();
  const dow = weekdaysMon().map((name) => `<div class="dow">${name}</div>`).join("");
  const cells = days.map((iso) => {
    const inMonth = iso.slice(0, 7) === monthPrefix;
    const dayItems = sortForDay(items.filter((item) => item.date === iso));
    const show = dayItems.slice(0, 3);
    const extra = dayItems.length - show.length;
    const cls = [
      "cell",
      inMonth ? "" : "is-out",
      iso === state.today ? "is-today" : "",
      iso === state.selectedDate ? "is-selected" : "",
    ].filter(Boolean).join(" ");
    return `<div class="${cls}" data-date="${iso}" role="gridcell" aria-label="${esc(formatDayHeading(iso))}">
      <div class="cell-top"><span class="date-num">${Number(iso.slice(8, 10))}</span></div>
      <div class="cell-items">${show.map(chipHtml).join("")}${extra > 0 ? `<button type="button" class="more" data-date="${iso}">${t("cal.more", { n: extra })}</button>` : ""}</div>
    </div>`;
  }).join("");
  return `<div class="month" data-testid="month-grid" style="--weeks:${weeks}">${dow}${cells}</div>`;
}

function renderWeek() {
  const start = startOfWeek(state.cursor);
  const items = visibleItems();
  const cols = Array.from({ length: 7 }, (_, index) => {
    const iso = addDays(start, index);
    const dayItems = sortForDay(items.filter((item) => item.date === iso));
    const show = dayItems.slice(0, 8);
    const extra = dayItems.length - show.length;
    const cls = [
      "week-col",
      iso === state.today ? "is-today" : "",
      iso === state.selectedDate ? "is-selected" : "",
    ].filter(Boolean).join(" ");
    return `<div class="${cls}" data-date="${iso}">
      <div class="week-head">
        <span class="dow-name">${weekdays()[weekdaySun0(iso)]}</span>
        <span class="date-num">${Number(iso.slice(8, 10))}</span>
      </div>
      <div class="cell-items">
        ${show.map(chipHtml).join("")}
        ${extra > 0 ? `<button type="button" class="more" data-date="${iso}">${t("cal.more", { n: extra })}</button>` : ""}
      </div>
    </div>`;
  }).join("");
  return `<div class="week" data-testid="week-grid">${cols}</div>`;
}

function shownListItems() {
  const month = state.cursor.slice(0, 7);
  const monthStart = `${month}-01`;
  return visibleItems().filter((item) =>
    item.date.slice(0, 7) === month || (item.status === "Belum" && item.date < state.today && item.date < monthStart));
}

async function markAllShownDone() {
  const todo = shownListItems().filter((item) => item.status !== "Siap");
  if (!todo.length) { toast(t("cal.markAllNone")); return; }
  if (!window.confirm(t("cal.markAllConfirm", { n: todo.length }))) return;
  const stamp = nowIsoKL();
  await persistMany(todo.map((item) => ({ ...item, status: "Siap", updatedAt: stamp })));
  toast(t("cal.markAllDone", { n: todo.length }));
}

function renderList() {
  const month = state.cursor.slice(0, 7);
  const items = visibleItems();
  const monthStart = `${month}-01`;
  const prior = sortForList(items.filter((item) => item.status === "Belum" && item.date < state.today && item.date < monthStart));
  const inMonth = items.filter((item) => item.date.slice(0, 7) === month);
  const dates = [...new Set(inMonth.map((item) => item.date))].sort();
  let html = `<div class="list-view" data-testid="list-view">`;
  if (prior.length) {
    html += `<section><h2 class="section-label">${t("cal.overdue")}</h2>${prior.map((item) => itemRow(item, { showDate: true })).join("")}</section>`;
  }
  if (!dates.length && !prior.length) {
    html += "";
  }
  for (const iso of dates) {
    const rows = sortForList(inMonth.filter((item) => item.date === iso));
    const mark = iso === state.today ? `<span class="today-pill">${t("cal.today")}</span>` : "";
    html += `<section><h2 class="list-date">${esc(formatListHeading(iso))} ${mark}</h2>${rows.map((item) => itemRow(item)).join("")}</section>`;
  }
  html += `</div>`;
  return html;
}

function notifCard(entry) {
  const item = entry.item;
  const kindLabel = entry.kind === "terlewat" ? t("cal.overdue") : entry.kind === "hariini" ? t("cal.today") : t("cal.upcoming");
  const when = item.time ? `${formatShortDate(item.date)} · ${item.time}` : formatShortDate(item.date);
  return `<article class="note-card ${entry.unread ? "is-unread" : ""}">
    <div class="note-kicker"><i class="dot" style="background:${brandColor(item.brand)}"></i>${kindLabel} · ${esc(item.brand)}</div>
    <button type="button" class="note-open" data-open="${esc(item.id)}">
      <h3>${esc(item.title)}</h3>
      <p class="note-meta">${typeIcon(item.type)} ${esc(typeLabel(item.type))} · ${esc(when)}</p>
    </button>
    <div class="note-actions">
      ${entry.unread ? `<button type="button" data-read="${esc(item.id)}">${t("notis.read")}</button>` : `<span class="read-flag">${t("notis.isRead")}</span>`}
      <button type="button" data-siap="${esc(item.id)}">${t("notis.markDone")}</button>
    </div>
  </article>`;
}

function renderNotis() {
  const notes = buildNotifications(state.items, state.today);
  const unread = notes.filter((entry) => entry.unread).length;
  const groups = [
    ["terlewat", t("cal.overdue")],
    ["hariini", t("cal.today")],
    ["nanti", t("cal.upcoming")],
  ];
  const body = notes.length
    ? groups.map(([kind, label]) => {
      const rows = notes.filter((entry) => entry.kind === kind);
      if (!rows.length) return "";
      return `<section class="note-group"><h2 class="section-label">${label}</h2>${rows.map(notifCard).join("")}</section>`;
    }).join("")
    : `<div class="empty"><p>${t("notis.emptyTitle")}</p><p class="muted">${t("notis.emptyHelp")}</p></div>`;
  return `<div class="notis" data-testid="notif-list">
    <div class="notis-head">
      <div class="notis-tools">
        <span class="muted">${t("notis.unread", { n: unread })}</span>
        <button type="button" class="btn-ghost" data-read-all ${unread ? "" : "disabled"}>${t("notis.readAll")}</button>
      </div>
    </div>
    ${body}
  </div>`;
}

const SET_ICONS = {
  notif: `<path d="M6 8a6 6 0 1 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9"/><path d="M10 20a2 2 0 0 0 4 0"/>`,
  lang: `<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>`,
  ext: `<path d="M10 4h4a2 2 0 0 1 2 2v1h2a2 2 0 0 1 2 2v3h-2a2 2 0 0 0 0 4h2v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3h2a2 2 0 0 0 0-4H4V9a2 2 0 0 1 2-2h2V6a2 2 0 0 1 2-2z"/>`,
};

function setCard(page, title, sub) {
  return `<button type="button" class="set-card" data-set-page="${page}" data-testid="set-card-${page}">
      <span class="set-ic"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SET_ICONS[page]}</svg></span>
      <span class="set-txt"><strong>${esc(title)}</strong><small>${esc(sub)}</small></span>
      <svg class="set-chev" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
    </button>`;
}

function settingsHead(title) {
  return `<div class="set-sub-head">
      <button type="button" class="icon-btn set-back" data-set-back aria-label="${esc(t("set.back"))}" data-testid="set-back"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg></button>
      <h2>${esc(title)}</h2>
    </div>`;
}

function renderSettings() {
  const settings = state.settings;
  if (state.setPage === "notif") {
    return `<div class="settings" data-testid="settings-notif">${settingsHead(t("set.notifTitle"))}
      <label class="set-toggle"><span>${t("set.notifToggle")}</span>
        <input type="checkbox" role="switch" id="set-notif" data-testid="set-notif"${state.notifOn ? " checked" : ""}>
      </label>
      <p class="help">${t("set.notifHelp")}</p>
    </div>`;
  }
  if (state.setPage === "lang") {
    const cur = getLang();
    const opt = (code, label) => `<button type="button" class="set-opt${cur === code ? " is-active" : ""}" data-lang="${code}" aria-pressed="${cur === code}" data-testid="lang-${code}">
        <span>${esc(label)}</span>${cur === code ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>` : ""}
      </button>`;
    return `<div class="settings" data-testid="settings-lang">${settingsHead(t("set.langTitle"))}
      <div class="set-list">${opt("ms", t("set.langMs"))}${opt("en", t("set.langEn"))}</div>
      <p class="help">${t("set.langHelp")}</p>
    </div>`;
  }
  if (state.setPage === "ext") {
    return `<div class="settings" data-testid="settings-ext">${settingsHead(t("set.extTitle"))}
    <p class="help">${t("set.extHelp")}</p>
    <label class="field"><span>${t("set.url")}</span>
      <input id="set-url" type="url" inputmode="url" autocomplete="off" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(settings.webAppUrl)}">
    </label>
    <label class="field"><span>${t("set.key")}</span>
      <span class="key-row">
        <input id="set-key" type="password" autocomplete="off" placeholder="ACCESS_KEY" value="${esc(settings.accessKey)}">
        <button type="button" class="btn-ghost" id="set-show-key">${t("set.show")}</button>
      </span>
    </label>
    <div class="settings-actions">
      <button type="button" class="btn-primary" id="set-save">${t("set.test")}</button>
      <button type="button" class="btn-ghost" id="set-sync">${t("set.sync")}</button>
      <button type="button" class="btn-ghost" id="set-disconnect">${t("set.demo")}</button>
    </div>
    <p class="form-error" id="set-msg">${esc(state.syncError || "")}</p>
    <h2 class="set-data-title">${t("set.dataTitle")}</h2>
    <p class="help">${t("set.dataHelp")}</p>
    <button type="button" class="btn-ghost" id="set-clear">${t("set.clear")}</button>
  </div>`;
  }
  return `<div class="settings" data-testid="settings">
    <h2 class="set-heading">${t("set.title")}</h2>
    <div class="set-list">
      ${setCard("notif", t("set.notif"), t("set.notifSub"))}
      ${setCard("lang", t("set.lang"), t("set.langSub"))}
      ${setCard("ext", t("set.ext"), t("set.extSub"))}
    </div>
  </div>`;
}

function renderView({ force = false } = {}) {
  const root = document.getElementById("view");
  if (state.view === "tetapan" && !force && document.getElementById("set-url")) return;
  const same = root.dataset.current === state.view;
  const top = root.scrollTop;
  root.dataset.current = state.view;
  const html = state.view === "minggu" ? renderWeek()
    : state.view === "senarai" ? renderList()
      : state.view === "notis" ? renderNotis()
        : state.view === "tetapan" ? renderSettings()
          : state.view === "nota" ? renderNotesView()
            : renderMonth();
  root.innerHTML = html;
  if (state.view === "nota") hydrate(root);
  if (same) root.scrollTop = top;
}

function dayBlock(iso) {
  const all = state.items.filter((item) => item.date === iso);
  const shown = sortForDay(all.filter((item) => passFilter(item, state.filters)));
  const label = iso === state.today ? t("cal.dayToday") : t("cal.day");
  const belum = shown.filter((item) => item.status === "Belum").length;
  let body;
  if (!all.length) body = `<p class="empty-copy">${t("cal.emptyDay")}</p>`;
  else if (!shown.length) body = `<p class="empty-copy">${t("cal.emptyFilter")}</p>`;
  else body = `<div class="day-list">${shown.map((item) => itemRow(item)).join("")}</div>`;
  return `<div class="day-head">
      <div>
        <p class="date-heading">${esc(formatDayHeading(iso))}</p>
        <p class="section-label">${label}</p>
        <p class="day-meta">${t("cal.left", { n: belum })}</p>
      </div>
      <button type="button" class="btn-ghost" data-add-date="${iso}">${t("top.add")}</button>
    </div>${body}`;
}

function renderDayPanel() {
  const iso = state.selectedDate || state.today;
  document.getElementById("day-panel-body").innerHTML = dayBlock(iso);
}

function renderSheet() {
  const iso = state.selectedDate || state.today;
  const sheet = document.getElementById("sheet");
  sheet.innerHTML = `<button type="button" class="sheet-backdrop" data-close-sheet aria-label="${t("cal.close")}"></button>
    <div class="sheet-card"><div class="grab"></div>${dayBlock(iso)}
      <button type="button" class="btn-ghost" data-close-sheet>${t("cal.close")}</button>
    </div>`;
}

function openSheet() {
  renderSheet();
  document.getElementById("sheet").hidden = false;
}

function closeSheet() {
  const sheet = document.getElementById("sheet");
  sheet.hidden = true;
  sheet.innerHTML = "";
}

function paintSelection() {
  document.querySelectorAll(".cell[data-date], .week-col[data-date]").forEach((el) => {
    el.classList.toggle("is-selected", el.dataset.date === state.selectedDate);
  });
}

function selectDay(iso) {
  const monthChanged = state.view === "bulan" && iso.slice(0, 7) !== state.cursor.slice(0, 7);
  state.selectedDate = iso;
  if (monthChanged) {
    state.cursor = iso;
    updateChrome();
    renderView({ force: true });
  } else {
    paintSelection();
  }
  renderDayPanel();
  if (state.view === "bulan") openSheet();
}

function refreshViews() {
  renderView({ force: state.view !== "tetapan" });
  renderDayPanel();
  if (!document.getElementById("sheet").hidden) renderSheet();
  renderBadges();
}

function optionTags(list, value, labelKey) {
  return list.map((item) => {
    const id = item.id;
    const label = labelKey ? item[labelKey] : item.id;
    return `<option value="${esc(id)}"${id === value ? " selected" : ""}>${esc(label)}</option>`;
  }).join("");
}

function openEditor(id, dateOverride) {
  const existing = id ? state.items.find((item) => item.id === id) : null;
  state.editing = existing ? { ...existing } : null;
  state.confirmDelete = false;
  const item = existing || {
    title: "",
    type: "Task",
    brand: "Umum",
    date: dateOverride || state.selectedDate || state.today,
    time: "",
    notes: "",
    status: "Belum",
    remind: "off",
  };
  const rule = parseRepeat(item.repeat) || { freq: "", until: "" };
  state.pendingForm = null;
  const modal = document.getElementById("modal");
  modal.innerHTML = `<button type="button" class="backdrop" data-close-modal aria-label="${t("ed.close")}"></button>
    <form class="dialog" id="item-form">
      <h2>${existing ? t("ed.edit") : t("ed.new")}</h2>
      <label class="field"><span>${t("ed.title")}</span><input id="f-title" required maxlength="200" value="${esc(item.title)}" autocomplete="off"></label>
      <div class="form-row">
        <label class="field"><span>${t("ed.type")}</span><select id="f-type">${optionTags(TYPES, item.type, "label")}</select></label>
        <label class="field"><span>${t("ed.brand")}</span>
          <span class="brand-pick"><i class="dot" id="brand-dot" style="background:${brandColor(item.brand)}"></i>
          <select id="f-brand">${optionTags(BRANDS, item.brand)}</select></span>
        </label>
      </div>
      <div class="form-row">
        <label class="field"><span>${t("ed.date")}</span><input id="f-date" type="date" required value="${esc(item.date)}"></label>
        <label class="field"><span>${t("ed.time")}</span><input id="f-time" type="time" value="${esc(item.time)}"></label>
      </div>
      <div class="form-row">
        <label class="field"><span>${t("ed.repeat")}</span><select id="f-repeat" data-testid="f-repeat">${REPEAT_OPTIONS.map((o) => `<option value="${o.id}"${o.id === rule.freq ? " selected" : ""}>${esc(o.label)}</option>`).join("")}</select></label>
        <label class="field" id="f-until-wrap"${rule.freq ? "" : " hidden"}><span>${t("ed.until")}</span><input id="f-until" type="date" value="${esc(rule.until)}"></label>
      </div>
      <label class="field"><span>${t("ed.notes")}</span><textarea id="f-notes" maxlength="4000">${esc(item.notes)}</textarea></label>
      <label class="field"><span>${t("ed.status")}</span>
        <select id="f-status">
          <option value="Belum"${item.status !== "Siap" ? " selected" : ""}>${t("status.Belum")}</option>
          <option value="Siap"${item.status === "Siap" ? " selected" : ""}>${t("status.Siap")}</option>
        </select>
      </label>
      <label class="switch"><input id="f-remind" type="checkbox"${item.remind === "on" ? " checked" : ""}><span>${t("ed.remind")}</span></label>
      <p class="form-error" id="form-error"></p>
      <div class="dialog-actions" id="dialog-actions">
        ${existing ? `<button type="button" class="btn-danger" id="btn-delete">${t("ed.delete")}</button>` : ""}
        <span class="spacer"></span>
        <button type="button" class="btn-ghost" data-close-modal>${t("ed.cancel")}</button>
        <button type="submit" class="btn-primary">${t("ed.save")}</button>
      </div>
    </form>`;
  modal.hidden = false;
  setTimeout(() => document.getElementById("f-title")?.focus(), 30);
}

function closeModal() {
  if (noteEditorOpen()) {
    closeNoteEditor();
    return;
  }
  const modal = document.getElementById("modal");
  modal.hidden = true;
  modal.innerHTML = "";
  state.editing = null;
  state.confirmDelete = false;
  state.pendingForm = null;
}

function showScopeChoice(kind) {
  const box = document.getElementById("dialog-actions");
  if (!box) return;
  const edit = kind === "edit";
  box.classList.add("is-scope");
  box.innerHTML = `<p class="scope-q">${edit ? t("ed.seriesEdit") : t("ed.seriesDelete")}</p>
    <button type="button" class="${edit ? "btn-primary" : "btn-danger"}" data-scope="${kind}:one">${edit ? t("ed.editOne") : t("ed.deleteOne")}</button>
    <button type="button" class="${edit ? "btn-ghost" : "btn-danger"}" data-scope="${kind}:future">${edit ? t("ed.editFuture") : t("ed.deleteFuture")}</button>
    <button type="button" class="btn-ghost" data-close-modal>${t("ed.cancel")}</button>`;
  box.scrollIntoView({ block: "end" });
}

function readForm() {
  const title = document.getElementById("f-title").value.trim();
  const date = document.getElementById("f-date").value;
  if (!title) return { error: t("ed.needTitle") };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: t("ed.needDate") };
  const freq = document.getElementById("f-repeat").value;
  const until = document.getElementById("f-until").value;
  if (freq) {
    const check = occurrenceDates(date, freq, until, MAX_OCCURRENCES);
    if (check.error) return { error: repeatErrorText(check.error) };
  }
  return {
    fields: {
      title,
      type: document.getElementById("f-type").value,
      brand: document.getElementById("f-brand").value,
      date,
      time: document.getElementById("f-time").value || "",
      notes: document.getElementById("f-notes").value.trim(),
      status: document.getElementById("f-status").value === "Siap" ? "Siap" : "Belum",
      remind: document.getElementById("f-remind").checked ? "on" : "off",
    },
    freq,
    until,
  };
}

function submitForm() {
  const error = document.getElementById("form-error");
  const form = readForm();
  if (form.error) {
    error.textContent = form.error;
    return;
  }
  error.textContent = "";
  if (state.editing?.seriesId) {
    state.pendingForm = form;
    showScopeChoice("edit");
    return;
  }
  applyForm(form, "one");
}

function applyForm(form, scope) {
  const plan = planSave(state.items, state.editing, form, scope, { stamp: nowIsoKL(), newId });
  const first = plan.upserts[0];
  state.selectedDate = first.date;
  if (state.view === "bulan" || state.view === "minggu" || state.view === "senarai") state.cursor = first.date;
  closeModal();
  if (plan.upserts.length === 1 && !plan.deletes.length) persistItem(first);
  else persistMany(plan.upserts, plan.deletes);
  toast(plan.upserts.length > 1 ? t("toast.savedN", { n: plan.upserts.length }) : t("toast.saved"));
}

function saveLocalItem(item) {
  const items = loadItems();
  const index = items.findIndex((row) => row.id === item.id);
  if (index >= 0) items[index] = item;
  else items.push(item);
  saveItems(items);
  state.items = items;
}

function dropOutboxFor(id) {
  saveOutbox(loadOutbox().filter((op) => {
    if (op.op === "upsert" && op.item?.id === id) return false;
    if (op.op === "delete" && op.id === id) return false;
    return true;
  }));
}

function enqueueUpsert(item) {
  const box = loadOutbox().filter((op) => !(op.op === "upsert" && op.item?.id === item.id) && !(op.op === "delete" && op.id === item.id));
  box.push({ op: "upsert", item });
  saveOutbox(box);
}

function enqueueDelete(id) {
  const box = loadOutbox().filter((op) => !(op.op === "upsert" && op.item?.id === id) && !(op.op === "delete" && op.id === id));
  box.push({ op: "delete", id });
  saveOutbox(box);
}

function mapError(err) {
  const code = err?.code || err?.message;
  if (code === "title_required") return t("ed.needTitle");
  if (code === "date_required") return t("ed.needDate");
  if (["unauthorized", "network", "bad_response", "no_sheet", "not_found"].includes(code)) return t(`err.${code}`);
  return t("err.generic");
}

async function markSynced() {
  state.mode = loadOutbox().length ? "pending" : "synced";
  state.syncedAt = nowIsoKL();
  state.syncError = "";
  updateChrome();
}

async function persistItem(item) {
  saveLocalItem(item);
  refreshViews();
  updateChrome();
  if (!configured()) {
    state.mode = "demo";
    updateChrome();
    return;
  }
  try {
    state.mode = "syncing";
    updateChrome();
    await apiUpsert(state.settings, item);
    dropOutboxFor(item.id);
    await markSynced();
  } catch (err) {
    enqueueUpsert(item);
    state.mode = "pending";
    state.syncError = mapError(err);
    updateChrome();
    toast(state.syncError);
  }
}

async function persistMany(upserts, deletes = []) {
  const stamp = nowIsoKL();
  const gone = new Set(deletes);
  const byId = new Map(loadItems().filter((row) => !gone.has(row.id)).map((row) => [row.id, row]));
  for (const item of upserts) byId.set(item.id, item);
  const items = [...byId.values()];
  saveItems(items);
  state.items = items;
  if (deletes.length) {
    const tombs = loadTombs();
    for (const id of deletes) tombs[id] = stamp;
    saveTombs(tombs);
  }
  for (const item of upserts) dropOutboxFor(item.id);
  for (const id of deletes) dropOutboxFor(id);
  refreshViews();
  updateChrome();
  if (!configured()) {
    state.mode = "demo";
    updateChrome();
    return;
  }
  try {
    state.mode = "syncing";
    updateChrome();
    if (upserts.length) await apiUpsertItems(state.settings, upserts);
    if (deletes.length) {
      await apiDeleteItems(state.settings, deletes);
      const left = loadTombs();
      for (const id of deletes) delete left[id];
      saveTombs(left);
    }
    await markSynced();
  } catch (err) {
    for (const item of upserts) enqueueUpsert(item);
    for (const id of deletes) enqueueDelete(id);
    state.mode = "pending";
    state.syncError = mapError(err);
    updateChrome();
    toast(state.syncError);
  }
}

async function persistStatus(id, forced) {
  const item = state.items.find((row) => row.id === id);
  if (!item) return;
  const status = forced || (item.status === "Siap" ? "Belum" : "Siap");
  if (item.status === status) return;
  const stamp = nowIsoKL();
  const next = { ...item, status, updatedAt: stamp };
  saveLocalItem(next);
  refreshViews();
  if (!configured()) return;
  try {
    state.mode = "syncing";
    updateChrome();
    await apiSetStatus(state.settings, id, status, stamp);
    dropOutboxFor(id);
    await markSynced();
  } catch (err) {
    enqueueUpsert(next);
    state.mode = "pending";
    state.syncError = mapError(err);
    updateChrome();
    toast(state.syncError);
  }
}

async function persistRead(id) {
  const item = state.items.find((row) => row.id === id);
  if (!item || !isUnread(item)) return;
  const stamp = nowIsoKL();
  const next = { ...item, readAt: stamp, updatedAt: stamp };
  saveLocalItem(next);
  refreshViews();
  if (!configured()) return;
  try {
    await apiMarkRead(state.settings, id, stamp);
    dropOutboxFor(id);
    await markSynced();
  } catch (err) {
    enqueueUpsert(next);
    state.mode = "pending";
    state.syncError = mapError(err);
    updateChrome();
    toast(state.syncError);
  }
}

async function persistReadAll() {
  const ids = buildNotifications(state.items, state.today).filter((entry) => entry.unread).map((entry) => entry.item.id);
  if (!ids.length) return;
  const stamp = nowIsoKL();
  const idSet = new Set(ids);
  const items = state.items.map((item) => (idSet.has(item.id) ? { ...item, readAt: stamp, updatedAt: stamp } : item));
  saveItems(items);
  state.items = items;
  refreshViews();
  if (!configured()) return;
  try {
    await apiMarkAllRead(state.settings, ids, stamp);
    await markSynced();
  } catch (err) {
    const box = loadOutbox();
    box.push({ op: "markAllRead", ids, readAt: stamp });
    saveOutbox(box);
    state.mode = "pending";
    state.syncError = mapError(err);
    updateChrome();
    toast(state.syncError);
  }
}

async function persistDelete(id) {
  const stamp = nowIsoKL();
  saveItems(loadItems().filter((item) => item.id !== id));
  state.items = loadItems();
  const tombs = loadTombs();
  tombs[id] = stamp;
  saveTombs(tombs);
  dropOutboxFor(id);
  refreshViews();
  closeModal();
  toast(t("toast.deleted"));
  if (!configured()) return;
  try {
    await apiDelete(state.settings, id);
    const left = loadTombs();
    delete left[id];
    saveTombs(left);
    await markSynced();
  } catch (err) {
    enqueueDelete(id);
    state.mode = "pending";
    state.syncError = mapError(err);
    updateChrome();
    toast(state.syncError);
  }
}

async function flushOutbox() {
  const box = discardSampleQueue().filter((op) => !(op.op === "upsert" && isSampleId(op.item?.id)));
  let i = 0;
  while (i < box.length) {
    const op = box[i];
    let j = i + 1;
    if (op.op === "upsert" || op.op === "delete") {
      while (j < box.length && box[j].op === op.op) j += 1;
    }
    try {
      if (op.op === "upsert") await apiUpsertItems(state.settings, box.slice(i, j).map((row) => row.item));
      else if (op.op === "delete") await apiDeleteItems(state.settings, box.slice(i, j).map((row) => row.id));
      else if (op.op === "markAllRead") await apiMarkAllRead(state.settings, op.ids, op.readAt);
    } catch (err) {
      saveOutbox(box.slice(i));
      throw err;
    }
    i = j;
  }
  saveOutbox([]);
}

async function sync(opts = {}) {
  if (!configured()) {
    state.mode = "demo";
    updateChrome();
    return;
  }
  if (state.syncing) return;
  state.syncing = true;
  state.mode = "syncing";
  updateChrome();
  try {
    await flushOutbox();
    const remote = (await apiList(state.settings)).items || [];
    const remoteNorm = withoutSamples(remote.map(normalizeItem).filter(Boolean));
    const tombs = loadTombs();
    for (const id of Object.keys(tombs)) {
      if (isSampleId(id) || !remoteNorm.some((item) => item.id === id)) delete tombs[id];
    }
    const merged = withoutSamples(mergeItems(withoutSamples(loadItems()), remoteNorm, tombs));
    saveItems(merged);
    saveTombs(tombs);
    state.items = merged;
    state.mode = loadOutbox().length ? "pending" : "synced";
    state.syncedAt = nowIsoKL();
    state.syncError = "";
    refreshViews();
    consumePendingItem(true);
    syncNotes({ quiet: true });
  } catch (err) {
    state.mode = loadOutbox().length ? "pending" : "error";
    state.syncError = mapError(err);
    if (!opts.quiet) toast(state.syncError);
  } finally {
    state.syncing = false;
    updateChrome();
  }
}

async function pushAndPull(settings) {
  discardSampleQueue();
  const remote = withoutSamples(((await apiList(settings)).items || []).map(normalizeItem).filter(Boolean));
  const local = withoutSamples(loadItems());
  const tombs = loadTombs();
  for (const id of Object.keys(tombs)) {
    if (isSampleId(id)) delete tombs[id];
  }
  const merged = withoutSamples(mergeItems(local, remote, tombs));
  const toPush = [];
  for (const item of merged) {
    if (isSampleId(item.id)) continue;
    const remoteItem = remote.find((row) => row.id === item.id);
    if (!remoteItem || (item.updatedAt || "") > (remoteItem.updatedAt || "")) toPush.push(item);
  }
  if (toPush.length) await apiUpsertItems(settings, toPush);
  for (const [id, at] of Object.entries(tombs)) {
    if (isSampleId(id)) continue;
    const remoteItem = remote.find((row) => row.id === id);
    if (remoteItem && at >= (remoteItem.updatedAt || "")) await apiDelete(settings, id);
  }
  const remote2 = withoutSamples(((await apiList(settings)).items || []).map(normalizeItem).filter(Boolean));
  saveItems(remote2);
  saveTombs({});
  saveOutbox([]);
  state.items = remote2;
  state.mode = "synced";
  state.syncedAt = nowIsoKL();
  state.syncError = "";
  consumePendingItem(true);
}

async function connectFromForm() {
  const url = cleanWebAppUrl(document.getElementById("set-url").value);
  const key = document.getElementById("set-key").value.trim();
  const msg = document.getElementById("set-msg");
  if (!url.startsWith("https://")) {
    msg.textContent = t("set.needHttps");
    return;
  }
  if (!url.endsWith("/exec")) {
    msg.textContent = t("set.needExec");
    return;
  }
  if (!key) {
    msg.textContent = t("set.needKey");
    return;
  }
  msg.textContent = t("set.connecting");
  const settings = { webAppUrl: url, accessKey: key };
  try {
    await apiPing(settings);
    saveSettings(settings);
    state.settings = settings;
    await pushAndPull(settings);
    queueAllNotes();
    syncNotes({ quiet: true });
    updateChrome();
    refreshViews();
    msg.textContent = t("set.connected");
    toast(t("set.connectedToast"));
  } catch (err) {
    msg.textContent = mapError(err);
  }
}

function disconnect() {
  saveSettings({ webAppUrl: "", accessKey: "" });
  state.settings = loadSettings();
  state.mode = "demo";
  state.syncError = "";
  updateChrome();
  const msg = document.getElementById("set-msg");
  if (msg) msg.textContent = t("set.demoMsg");
  toast(t("set.demoToast"));
}

function shift(dir) {
  refreshToday();
  if (state.view === "minggu") state.cursor = addDays(state.cursor, dir * 7);
  else state.cursor = addMonths(state.cursor, dir);
  state.selectedDate = state.cursor;
  closeSheet();
  updateChrome();
  renderView({ force: true });
  renderDayPanel();
}

function goToday() {
  refreshToday();
  state.cursor = state.today;
  state.selectedDate = state.today;
  closeSheet();
  if (state.view === "notis" || state.view === "tetapan" || state.view === "nota") go("bulan");
  else {
    updateChrome();
    renderView({ force: true });
    renderDayPanel();
  }
}

let toastTimer = 0;
function toast(message, opts = {}) {
  if (opts.notif && !state.notifOn) return;
  const el = document.getElementById("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

const FILTER_CHEVRON = `<svg class="chevron" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.1 4.2 6 8l3.9-3.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function filterSelectHtml(btnId, menuId, label, options) {
  return `<button type="button" class="fselect-btn" id="${btnId}" aria-haspopup="listbox" aria-expanded="false" aria-controls="${menuId}">
    <span class="fselect-value"><span class="dot fselect-dot" hidden></span><span class="fselect-text">${label}</span></span>
    ${FILTER_CHEVRON}
  </button>
  <div class="fselect-menu" id="${menuId}" role="listbox" hidden>${options}</div>`;
}

function buildFilters() {
  const brandOpts = [`<button type="button" class="fselect-opt" role="option" data-brand="Semua">${t("filter.allBrands")}</button>`]
    .concat(BRANDS.map((brand) => `<button type="button" class="fselect-opt" role="option" data-brand="${esc(brand.id)}"><span class="dot" style="background:${brand.color}"></span>${esc(brand.id)}</button>`))
    .join("");
  const typeOpts = [`<button type="button" class="fselect-opt" role="option" data-type="Semua">${t("filter.allTypes")}</button>`]
    .concat(TYPES.map((type) => `<button type="button" class="fselect-opt" role="option" data-type="${esc(type.id)}">${esc(type.label)}</button>`))
    .join("");
  const statusOpts = [
    ["Semua", t("filter.allStatus")],
    ["Belum", t("status.Belum")],
    ["Siap", t("status.Siap")],
  ].map(([value, label]) => `<button type="button" class="fselect-opt" role="option" data-status="${esc(value)}">${esc(label)}</button>`).join("");
  document.getElementById("brand-filters").innerHTML = filterSelectHtml("brand-filters-btn", "brand-filters-menu", t("filter.brand"), brandOpts);
  document.getElementById("type-filters").innerHTML = filterSelectHtml("type-filters-btn", "type-filters-menu", t("filter.type"), typeOpts);
  document.getElementById("status-filters").innerHTML = filterSelectHtml("status-filters-btn", "status-filters-menu", t("filter.status"), statusOpts);
}

function markFilterOptions(key, current) {
  document.querySelectorAll(`[data-${key}]`).forEach((btn) => {
    const on = btn.dataset[key] === current;
    btn.classList.toggle("is-active", on);
    if (btn.getAttribute("role") === "option") btn.setAttribute("aria-selected", on ? "true" : "false");
  });
}

function paintFilterSelect(id, { label, active, dot, aria }) {
  const root = document.getElementById(id);
  if (!root) return;
  root.classList.toggle("is-filtered", active);
  const text = root.querySelector(".fselect-text");
  const dotEl = root.querySelector(".fselect-dot");
  const btn = root.querySelector(".fselect-btn");
  if (text) text.textContent = label;
  if (btn && aria) btn.setAttribute("aria-label", aria);
  if (!dotEl) return;
  dotEl.hidden = !dot;
  dotEl.style.background = dot || "";
}

function syncFilterSelects() {
  const brandOn = state.filters.brand !== "Semua";
  const typeOn = state.filters.type !== "Semua";
  const statusOn = state.filters.status !== "Semua";
  paintFilterSelect("brand-filters", {
    label: brandOn ? state.filters.brand : t("filter.brand"),
    active: brandOn,
    dot: brandOn ? brandColor(state.filters.brand) : "",
    aria: brandOn ? `${t("filter.brandAria")}, ${state.filters.brand}` : t("filter.brandAria"),
  });
  paintFilterSelect("type-filters", {
    label: typeOn ? typeLabel(state.filters.type) : t("filter.type"),
    active: typeOn,
    dot: "",
    aria: typeOn ? `${t("filter.type")}, ${typeLabel(state.filters.type)}` : t("filter.type"),
  });
  paintFilterSelect("status-filters", {
    label: statusOn ? t(`status.${state.filters.status}`) : t("filter.status"),
    active: statusOn,
    dot: "",
    aria: statusOn ? `${t("filter.status")}, ${t(`status.${state.filters.status}`)}` : t("filter.status"),
  });
}

function closeFilterMenus() {
  document.querySelectorAll(".fselect.is-open").forEach((el) => {
    el.classList.remove("is-open");
    const btn = el.querySelector(".fselect-btn");
    const menu = el.querySelector(".fselect-menu");
    if (btn) btn.setAttribute("aria-expanded", "false");
    if (menu) menu.hidden = true;
  });
}

function openFilterMenu(el) {
  el.classList.add("is-open");
  const btn = el.querySelector(".fselect-btn");
  const menu = el.querySelector(".fselect-menu");
  if (btn) btn.setAttribute("aria-expanded", "true");
  if (menu) menu.hidden = false;
}

function relang() {
  applyI18n(document);
  buildFilters();
  updateChrome();
  renderView({ force: true });
  renderDayPanel();
  if (!document.getElementById("sheet").hidden) renderSheet();
  renderBadges();
}

function openSettingsPage(page) {
  state.setPage = page;
  renderView({ force: true });
  document.getElementById("view").scrollTop = 0;
}

function onClick(event) {
  if (!event.target.closest(".fselect")) closeFilterMenus();
  if (handleNotesClick(event)) return;
  const toggle = event.target.closest("[data-toggle]");
  if (toggle) {
    persistStatus(toggle.dataset.toggle);
    return;
  }
  const read = event.target.closest("[data-read]");
  if (read) {
    persistRead(read.dataset.read);
    return;
  }
  const siap = event.target.closest("[data-siap]");
  if (siap) {
    persistStatus(siap.dataset.siap, "Siap");
    return;
  }
  const readAll = event.target.closest("[data-read-all]");
  if (readAll && !readAll.disabled) {
    persistReadAll();
    return;
  }
  if (event.target.closest("[data-close-modal]")) {
    closeModal();
    return;
  }
  if (event.target.closest("[data-close-sheet]")) {
    closeSheet();
    return;
  }
  if (event.target.closest("#btn-delete")) {
    const button = event.target.closest("#btn-delete");
    if (state.editing?.seriesId) {
      showScopeChoice("delete");
      return;
    }
    if (!state.confirmDelete) {
      state.confirmDelete = true;
      button.textContent = t("ed.confirmDelete");
      return;
    }
    if (state.editing?.id) persistDelete(state.editing.id);
    return;
  }
  const scopeBtn = event.target.closest("[data-scope]");
  if (scopeBtn) {
    const [kind, scope] = scopeBtn.dataset.scope.split(":");
    if (kind === "edit" && state.pendingForm) {
      applyForm(state.pendingForm, scope);
    } else if (kind === "delete" && state.editing) {
      const ids = seriesTargets(state.items, state.editing, scope).map((row) => row.id);
      closeModal();
      persistMany([], ids);
      toast(ids.length > 1 ? t("toast.deletedN", { n: ids.length }) : t("toast.deleted"));
    }
    return;
  }
  const addDate = event.target.closest("[data-add-date]");
  if (addDate) {
    state.selectedDate = addDate.dataset.addDate;
    openEditor(null, addDate.dataset.addDate);
    return;
  }
  const open = event.target.closest("[data-open]");
  if (open) {
    const item = state.items.find((row) => row.id === open.dataset.open);
    if (item) {
      state.selectedDate = item.date;
      renderDayPanel();
      paintSelection();
    }
    openEditor(open.dataset.open);
    return;
  }
  const filterBtn = event.target.closest(".fselect-btn");
  if (filterBtn) {
    const wrap = filterBtn.closest(".fselect");
    const willOpen = !wrap.classList.contains("is-open");
    closeFilterMenus();
    if (willOpen) openFilterMenu(wrap);
    return;
  }
  const brand = event.target.closest("[data-brand]");
  if (brand) {
    state.filters.brand = brand.dataset.brand;
    closeFilterMenus();
    updateChrome();
    refreshViews();
    return;
  }
  const type = event.target.closest("[data-type]");
  if (type) {
    state.filters.type = type.dataset.type;
    closeFilterMenus();
    updateChrome();
    refreshViews();
    return;
  }
  const status = event.target.closest("[data-status]");
  if (status) {
    state.filters.status = status.dataset.status;
    closeFilterMenus();
    updateChrome();
    refreshViews();
    return;
  }
  const dateEl = event.target.closest("[data-date]");
  if (dateEl?.dataset.date) {
    selectDay(dateEl.dataset.date);
    return;
  }
  const setPage = event.target.closest("[data-set-page]");
  if (setPage) {
    openSettingsPage(setPage.dataset.setPage);
    return;
  }
  if (event.target.closest("[data-set-back]")) {
    openSettingsPage("");
    return;
  }
  const langBtn = event.target.closest("[data-lang]");
  if (langBtn) {
    setLang(langBtn.dataset.lang);
    relang();
    return;
  }
  const nav = event.target.closest("[data-nav]");
  if (nav) {
    if (nav.dataset.nav === "tetapan" && state.view === "tetapan" && state.setPage) openSettingsPage("");
    go(nav.dataset.nav);
    return;
  }
  if (event.target.closest("#btn-add")) {
    if (state.view === "nota") openNoteEditor(null);
    else openEditor(null);
    return;
  }
  if (event.target.closest("#btn-prev")) {
    shift(-1);
    return;
  }
  if (event.target.closest("#btn-next")) {
    shift(1);
    return;
  }
  if (event.target.closest("#btn-today")) {
    goToday();
    return;
  }
  if (event.target.closest("#btn-bell") || event.target.closest("#btn-settings")) {
    go(event.target.closest("#btn-settings") ? "tetapan" : "notis");
    return;
  }
  if (event.target.closest("#set-save")) {
    connectFromForm();
    return;
  }
  if (event.target.closest("#set-sync")) {
    sync();
    return;
  }
  if (event.target.closest("#set-disconnect")) {
    disconnect();
    return;
  }
  if (event.target.closest("#set-show-key")) {
    const input = document.getElementById("set-key");
    const button = event.target.closest("#set-show-key");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.textContent = show ? t("set.hide") : t("set.show");
    return;
  }
  if (event.target.closest("#set-clear")) {
    const connected = configured();
    const message = connected
      ? t("set.clearConnected")
      : t("set.clearDemo");
    if (!window.confirm(message)) return;
    clearLocalData();
    clearNotesCache().then(() => refreshViews());
    state.items = [];
    refreshViews();
    toast(connected ? t("set.clearedCache") : t("set.cleared"));
    if (connected) sync();
  }
}

function bind() {
  document.body.addEventListener("click", onClick);
  bindNotes();
  document.body.addEventListener("submit", (event) => {
    if (event.target.id !== "item-form") return;
    event.preventDefault();
    submitForm();
  });
  document.body.addEventListener("change", (event) => {
    if (event.target.id === "set-notif") {
      state.notifOn = event.target.checked;
      saveNotifEnabled(state.notifOn);
      renderBadges();
    }
    if (event.target.id === "f-repeat") {
      const wrap = document.getElementById("f-until-wrap");
      if (wrap) wrap.hidden = !event.target.value;
    }
    if (event.target.id === "f-brand") {
      const dot = document.getElementById("brand-dot");
      if (dot) dot.style.background = brandColor(event.target.value);
    }
  });
  document.getElementById("btn-mark-all").addEventListener("click", () => { markAllShownDone(); });
  const searchEl = document.getElementById("search");
  const searchClear = document.getElementById("search-clear");
  searchEl.addEventListener("input", () => { searchClear.hidden = !searchEl.value; });
  searchClear.addEventListener("click", (event) => {
    event.preventDefault();
    searchEl.value = "";
    searchEl.dispatchEvent(new Event("input", { bubbles: true }));
    searchEl.focus();
  });
  document.getElementById("search").addEventListener("input", (event) => {
    state.filters.q = event.target.value;
    refreshViews();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!document.getElementById("modal").hidden) closeModal();
    else if (document.querySelector(".fselect.is-open")) closeFilterMenus();
    else closeSheet();
  });
  window.addEventListener("hashchange", () => applyView(parseHash()));
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (isDesktop()) closeSheet();
      if (state.view === "bulan" || state.view === "minggu") renderView({ force: true });
    }, 150);
  });
  document.addEventListener("visibilitychange", () => {
    refreshToday();
    if (document.visibilityState === "visible") {
      updateChrome();
      refreshViews();
      sync({ quiet: true });
    }
  });
  setInterval(() => sync({ quiet: true }), 120000);
}

function itemQueryId() {
  try {
    return new URL(window.location.href).searchParams.get("item")?.trim() || "";
  } catch (err) {
    return "";
  }
}

function clearItemQuery() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("item")) return;
  url.searchParams.delete("item");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

function consumePendingItem(done) {
  const id = state.pendingItemId;
  if (!id) return;
  const item = state.items.find((row) => row.id === id);
  if (!item) {
    if (done) {
      state.pendingItemId = "";
      clearItemQuery();
    }
    return;
  }
  state.pendingItemId = "";
  clearItemQuery();
  state.selectedDate = item.date;
  state.cursor = item.date;
  updateChrome();
  renderView({ force: true });
  renderDayPanel();
  openEditor(item.id);
}

function boot() {
  state.settings = loadSettings();
  state.notifOn = loadNotifEnabled();
  applyI18n(document);
  state.items = purgeSampleData();
  state.pendingItemId = itemQueryId();
  refreshToday();
  state.cursor = state.today;
  state.selectedDate = state.today;
  state.mode = configured() ? "syncing" : "demo";
  initNotes({
    toast,
    mapError,
    settings: () => state.settings,
    configured,
    onChange: () => {
      if (state.view === "nota") renderView({ force: true });
    },
  });
  buildFilters();
  bind();
  if (!location.hash) history.replaceState(null, "", "#bulan");
  applyView(parseHash());
  consumePendingItem(!configured());
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
  if (configured()) sync({ quiet: true });
  else syncNotes({ quiet: true });
}

boot();
