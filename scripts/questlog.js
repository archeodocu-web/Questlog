const MODULE_ID = "questlog";
const SOCKET_NAME = `module.${MODULE_ID}`;
const DATA_SETTING = "sharedData";
const DATA_VERSION = 2;
const MAX_RECORDS_PER_COLLECTION = 500;
const MAX_TOTAL_JSON_LENGTH = 900_000;
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const IMAGE_UPLOAD_TYPES = Object.freeze({
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif"
});

const COLLECTIONS = Object.freeze(["quests", "locations", "people", "notes"]);
const TAB_CONFIG = Object.freeze([
  { id: "quests", label: "Quests", icon: "⚑" },
  { id: "locations", label: "Orte", icon: "⌖" },
  { id: "people", label: "Personen", icon: "♙" },
  { id: "notes", label: "Notizen", icon: "✎" },
  { id: "completed", label: "Abgeschlossen", icon: "✓" }
]);

function emptyState() {
  return {
    schemaVersion: DATA_VERSION,
    revision: 0,
    updatedAt: 0,
    quests: [],
    locations: [],
    people: [],
    notes: []
  };
}

function safeText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.replace(/\u0000/g, "").slice(0, maxLength).trim();
}

function safeImagePath(value) {
  const path = safeText(value, 500);
  if (!path || /^(?:javascript|data|vbscript):/i.test(path)) return "";
  return path;
}

function normalizeId(value) {
  if (typeof value !== "string") return "";
  const id = value.trim();
  return /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : "";
}

function normalizeGoals(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 40).map((goal, index) => {
    if (typeof goal === "string") {
      const text = safeText(goal, 240);
      return text ? { id: `goal-${index + 1}`, text, done: false } : null;
    }
    if (!goal || typeof goal !== "object") return null;
    const text = safeText(goal.text, 240);
    if (!text) return null;
    return {
      id: normalizeId(goal.id) || `goal-${index + 1}`,
      text,
      done: Boolean(goal.done)
    };
  }).filter(Boolean);
}

function normalizeRecord(collection, raw, previous = null) {
  if (!raw || typeof raw !== "object") return null;
  const id = normalizeId(raw.id);
  const title = safeText(raw.title, 120);
  if (!id || !title) return null;

  const now = Date.now();
  const record = {
    id,
    title,
    description: safeText(raw.description, collection === "notes" ? 20000 : 12000),
    image: safeImagePath(raw.image),
    createdAt: Number.isFinite(previous?.createdAt) ? previous.createdAt : (Number.isFinite(raw.createdAt) ? raw.createdAt : now),
    updatedAt: now
  };

  if (collection === "quests") {
    const allowedStatuses = ["planned", "active", "completed"];
    record.status = allowedStatuses.includes(raw.status) ? raw.status : "active";
    record.goals = normalizeGoals(raw.goals);
    record.rewards = safeText(raw.rewards, 4000);
  }
  return record;
}

function normalizeState(raw) {
  const result = emptyState();
  if (!raw || typeof raw !== "object") return result;

  result.revision = Number.isSafeInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
  result.updatedAt = Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0;

  for (const collection of COLLECTIONS) {
    const source = Array.isArray(raw[collection]) ? raw[collection] : [];
    const records = [];
    for (const item of source.slice(0, MAX_RECORDS_PER_COLLECTION)) {
      const record = normalizeRecord(collection, item, item);
      if (record && !records.some(existing => existing.id === record.id)) {
        // Retain original timestamps when reading persisted data.
        record.createdAt = Number.isFinite(item.createdAt) ? item.createdAt : record.createdAt;
        record.updatedAt = Number.isFinite(item.updatedAt) ? item.updatedAt : record.updatedAt;
        records.push(record);
      }
    }
    result[collection] = records;
  }
  return result;
}

function validateImport(payload) {
  if (!payload || payload.module !== MODULE_ID || !payload.data || typeof payload.data !== "object") {
    throw new Error("Keine gültige Questlog-Sicherung. Bitte eine zuvor exportierte Questlog-JSON auswählen.");
  }
  const data = payload.data;
  if (!Number.isInteger(data.schemaVersion) || data.schemaVersion < 1 || data.schemaVersion > DATA_VERSION) {
    throw new Error("Diese Version der Questlog-Sicherung wird nicht unterstützt.");
  }
  for (const name of COLLECTIONS) {
    if (!Array.isArray(data[name]) || data[name].length > MAX_RECORDS_PER_COLLECTION) throw new Error(`Ungültiger Bereich ${name} oder zu viele Einträge.`);
    const ids = new Set();
    for (const record of data[name]) {
      if (!record || !normalizeId(record.id) || !safeText(record.title, 120) || ids.has(record.id)) throw new Error(`Ungültiger oder doppelter Eintrag in ${name}.`);
      ids.add(record.id);
      if (typeof record.title !== "string" || record.title.length > 120 || (record.description != null && (typeof record.description !== "string" || record.description.length > (name === "notes" ? 20000 : 12000))) || (record.image != null && (typeof record.image !== "string" || record.image.length > 500 || (record.image && !safeImagePath(record.image))))) throw new Error(`Ungültige oder zu lange Daten in ${name}.`);
      if (name === "quests" && (!Array.isArray(record.goals) || record.goals.length > 40 || record.goals.some(g => !g || typeof g.text !== "string" || !g.text.trim() || g.text.length > 240) || !["planned", "active", "completed"].includes(record.status) || typeof record.rewards !== "string" || record.rewards.length > 4000)) throw new Error("Ungültige Questdaten in der Sicherung.");
    }
  }
  const result = normalizeState(data);
  if (JSON.stringify(result).length > MAX_TOTAL_JSON_LENGTH) throw new Error("Die Sicherung ist für das Questlog zu groß.");
  return result;
}

function randomId() {
  if (globalThis.foundry?.utils?.randomID) return foundry.utils.randomID(16);
  return `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function activeGMExists() {
  return Boolean(game.users?.find(user => user.isGM && user.active));
}

function notify(level, message) {
  const method = ui.notifications?.[level];
  if (typeof method === "function") method.call(ui.notifications, message);
}

let sharedState = emptyState();
let appInstance = null;
let hostWriteQueue = Promise.resolve();

function openQuestlog() {
  if (appInstance) {
    if (appInstance.minimized) appInstance.maximize();
    if (appInstance.rendered) appInstance.bringToFront();
    else appInstance.render({ force: true });
    return appInstance;
  }
  const application = new QuestlogApplication();
  application.render({ force: true });
  return application;
}

function toggleQuestlog() {
  // A minimized window is treated as closed from the user's perspective:
  // pressing the key restores it instead of closing the hidden application.
  if (appInstance?.rendered && !appInstance.minimized) {
    void appInstance.close();
    return null;
  }
  return openQuestlog();
}

function refreshOpenApp() {
  if (appInstance?.rendered) appInstance.render();
}

function broadcastState(requestId = null) {
  const message = {
    type: "state",
    requestId,
    data: sharedState
  };
  game.socket.emit(SOCKET_NAME, message);
  if (appInstance && requestId && appInstance.pendingRequestId === requestId) {
    appInstance.pendingRequestId = null;
    appInstance.pendingOperation = null;
    appInstance.draft = null;
    appInstance.syncStatus = "synced";
  }
  refreshOpenApp();
}

function rejectWrite(requestId, reason) {
  const cleanRequestId = normalizeId(requestId);
  const cleanReason = safeText(reason, 240) || "Die Änderung konnte nicht gespeichert werden.";
  game.socket.emit(SOCKET_NAME, {
    type: "write-error",
    requestId: cleanRequestId,
    reason: cleanReason
  });
  if (appInstance && appInstance.pendingRequestId === cleanRequestId) {
    appInstance.pendingRequestId = null;
    appInstance.pendingOperation = null;
    appInstance.syncStatus = "error";
    notify("error", cleanReason);
    appInstance.render();
  }
}

async function persistWrite(message) {
  const requestId = normalizeId(message.requestId);
  const collection = message.collection;
  const operation = message.operation;

  if (!requestId) throw new Error("Ungültige Anfragekennung.");
  if (operation !== "restore" && !COLLECTIONS.includes(collection)) throw new Error("Ungültiger Questlog-Bereich.");

  const current = normalizeState(game.settings.get(MODULE_ID, DATA_SETTING));
  const next = structuredClone(current);

  if (operation === "restore") {
    if (!game.user.isGM || !message.localRestore) throw new Error("Nur die Spielleitung darf Sicherungen importieren.");
    const restored = validateImport(message.data);
    for (const name of COLLECTIONS) next[name] = restored[name];
  } else if (operation === "upsert") {
    const incoming = message.record;
    if (!incoming || typeof incoming !== "object") throw new Error("Ungültiger Datensatz.");
    const id = normalizeId(incoming.id);
    if (!id) throw new Error("Ungültige Datensatz-ID.");
    const index = next[collection].findIndex(record => record.id === id);
    const previous = index >= 0 ? next[collection][index] : null;
    if (!previous && next[collection].length >= MAX_RECORDS_PER_COLLECTION) {
      throw new Error("Dieser Bereich enthält bereits die maximale Anzahl an Einträgen.");
    }
    const cleaned = normalizeRecord(collection, incoming, previous);
    if (!cleaned) throw new Error("Titel und Datensatz-ID müssen gültig sein.");
    if (index >= 0) next[collection][index] = cleaned;
    else next[collection].push(cleaned);
  } else if (operation === "delete") {
    const id = normalizeId(message.id);
    if (!id) throw new Error("Ungültige Datensatz-ID.");
    next[collection] = next[collection].filter(record => record.id !== id);
  } else {
    throw new Error("Unbekannte Speicheraktion.");
  }

  next.schemaVersion = DATA_VERSION;
  next.revision = current.revision + 1;
  next.updatedAt = Date.now();
  if (JSON.stringify(next).length > MAX_TOTAL_JSON_LENGTH) {
    throw new Error("Das Questlog ist zu groß. Bitte kürze ältere oder sehr lange Einträge.");
  }

  await game.settings.set(MODULE_ID, DATA_SETTING, next);
  sharedState = normalizeState(game.settings.get(MODULE_ID, DATA_SETTING));
  broadcastState(requestId);
  if (operation === "restore") notify("info", "Questlog-Sicherung wurde für die ganze Gruppe wiederhergestellt.");
}

function enqueueHostWrite(message) {
  hostWriteQueue = hostWriteQueue
    .then(() => persistWrite(message))
    .catch(error => {
      console.error(`${MODULE_ID} | Speicherfehler`, error);
      rejectWrite(message?.requestId, error?.message || "Speicherfehler.");
    });
  return hostWriteQueue;
}

function handleSocketMessage(message) {
  if (!message || typeof message !== "object" || !game.user) return;

  if (message.type === "request-state" && game.user.isGM) {
    sharedState = normalizeState(game.settings.get(MODULE_ID, DATA_SETTING));
    broadcastState(normalizeId(message.requestId));
    return;
  }

  if (message.type === "write" && game.user.isGM) {
    if (message.operation === "restore") return;
    enqueueHostWrite(message);
    return;
  }

  if (message.type === "state") {
    sharedState = normalizeState(message.data);
    if (appInstance) {
      if (message.requestId && appInstance.pendingRequestId === message.requestId) {
        appInstance.pendingRequestId = null;
        appInstance.pendingOperation = null;
        appInstance.draft = null;
        appInstance.syncStatus = "synced";
      }
      appInstance.render();
    }
    return;
  }

  if (message.type === "write-error" && appInstance && appInstance.pendingRequestId === message.requestId) {
    appInstance.pendingRequestId = null;
    appInstance.pendingOperation = null;
    appInstance.syncStatus = "error";
    notify("error", message.reason || "Questlog konnte nicht gespeichert werden.");
    appInstance.render();
  }
}

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

class QuestlogApplication extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "questlog-window",
    classes: ["questlog-window"],
    window: {
      title: "Questlog",
      icon: "fa-solid fa-book-open",
      resizable: true
    },
    position: {
      width: 1240,
      height: 790
    },
    actions: {
      switchTab: this.#switchTab,
      selectEntry: this.#selectEntry,
      createEntry: this.#createEntry,
      applySearch: this.#applySearch,
      saveEntry: this.#saveEntry,
      deleteEntry: this.#deleteEntry,
      toggleGoal: this.#toggleGoal,
      exportData: this.#exportData,
      selectImage: this.#selectImage,
      selectImageFromLibrary: this.#selectImageFromLibrary,
      clearImage: this.#clearImage
    }
  };

  static PARTS = {
    main: {
      template: "modules/questlog/templates/questlog.hbs"
    }
  };

  constructor(options = {}) {
    super(options);
    this.activeTab = "quests";
    this.selectedByTab = {};
    this.searchTerm = "";
    this.draft = null;
    this.pendingRequestId = null;
    this.pendingOperation = null;
    this.syncStatus = "connecting";
    appInstance = this;
  }

  async _prepareContext() {
    const base = await super._prepareContext();
    const collection = this.activeTab === "completed" ? "quests" : this.activeTab;
    const isQuestTab = collection === "quests";
    const query = this.searchTerm.toLocaleLowerCase("de-DE");
    const allRecords = Array.isArray(sharedState[collection]) ? sharedState[collection] : [];
    let records = isQuestTab
      ? allRecords.filter(record => this.activeTab === "completed" ? record.status === "completed" : record.status !== "completed")
      : [...allRecords];

    records = records
      .filter(record => !query || `${record.title} ${record.description}`.toLocaleLowerCase("de-DE").includes(query))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    const selectedId = this.selectedByTab[this.activeTab];
    const selectedRecord = records.find(record => record.id === selectedId)
      || (this.draft?.tab === this.activeTab ? this.draft.record : null)
      || null;

    const entries = records.map(record => ({
      ...record,
      image: safeImagePath(record.image),
      selected: selectedRecord?.id === record.id,
      preview: safeText(record.description, 96) || (record.status === "planned" ? "Geplant" : "Noch keine Beschreibung"),
      statusLabel: collection === "quests"
        ? (record.status === "planned" ? "Geplant" : record.status === "completed" ? "Abgeschlossen" : "Aktiv")
        : ""
    }));

    const tabs = TAB_CONFIG.map(tab => ({
      ...tab,
      active: tab.id === this.activeTab,
      count: tab.id === "completed"
        ? sharedState.quests.filter(record => record.status === "completed").length
        : tab.id === "quests"
          ? sharedState.quests.filter(record => record.status !== "completed").length
          : sharedState[tab.id].length
    }));

    const goals = selectedRecord?.goals || [];
    const goalDoneCount = goals.filter(goal => goal.done).length;
    const selected = selectedRecord ? {
      ...selectedRecord,
      goalsText: goals.map(goal => goal.text).join("\n"),
      goalDoneCount,
      goalTotalCount: goals.length,
      goalProgress: goals.length ? Math.round((goalDoneCount / goals.length) * 100) : 0,
      hasGoals: goals.length > 0,
      isActive: selectedRecord.status === "active",
      isPlanned: selectedRecord.status === "planned",
      isCompleted: selectedRecord.status === "completed"
    } : null;

    const gmOnline = activeGMExists();
    const syncLabel = !gmOnline
      ? "GM-Speicher offline"
      : this.syncStatus === "pending" ? "Speichere …"
        : this.syncStatus === "error" ? "Speicherfehler"
          : "Gruppensynchronisation aktiv";

    return {
      ...base,
      tabs,
      entries,
      selected,
      hasSelection: Boolean(selected),
      isQuestTab,
      isNotesTab: collection === "notes",
      isExisting: Boolean(selected && !this.draft),
      activeLabel: TAB_CONFIG.find(tab => tab.id === this.activeTab)?.label || "Questlog",
      searchTerm: this.searchTerm,
      gmOnline,
      syncLabel,
      syncClass: gmOnline ? (this.syncStatus === "error" ? "is-error" : "is-online") : "is-offline",
      isSaving: Boolean(this.pendingRequestId),
      isUploadingImage: Boolean(this.isUploadingImage),
      revision: sharedState.revision || 0
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.#closeImagePreview(false);
    this.imagePreviewListenerController?.abort();
    this.imagePreviewListenerController = new AbortController();
    this.element?.addEventListener("click", event => {
      const image = event.target?.closest?.(".questlog-entry-thumb img, .questlog-image-preview");
      if (!image || !this.element?.contains(image)) {
        clearTimeout(this.imageClickTimer);
        this.imageClickTimer = null;
        return;
      }

      // Keep the entry-card single-click action, but defer it briefly so a
      // second click can open the image without the card re-rendering first.
      if (image.matches(".questlog-entry-thumb img")) {
        event.preventDefault();
        event.stopPropagation();
        if (event.detail >= 2) {
          clearTimeout(this.imageClickTimer);
          this.imageClickTimer = null;
          this.#openImagePreview(image);
          return;
        }
        clearTimeout(this.imageClickTimer);
        this.imageClickTimer = setTimeout(() => {
          this.imageClickTimer = null;
          const card = image.closest(".questlog-entry-card");
          const id = normalizeId(card?.dataset.id);
          if (!id || !image.isConnected) return;
          this.selectedByTab[this.activeTab] = id;
          this.draft = null;
          this.render();
        }, 280);
        return;
      }

      if (event.detail >= 2) {
        event.preventDefault();
        event.stopPropagation();
        this.#openImagePreview(image);
      }
    }, { capture: true, signal: this.imagePreviewListenerController.signal });

    this.element?.querySelector(".questlog-edit-form")?.addEventListener("submit", event => {
      event.preventDefault();
    }, { once: true });

    const imageInput = this.element?.querySelector(".questlog-image-file");
    imageInput?.addEventListener("change", event => this.#uploadImage(event));

    const imageStage = this.element?.querySelector(".questlog-image-stage");
    imageStage?.addEventListener("dragenter", event => {
      event.preventDefault();
      imageStage.classList.add("is-dragover");
    });
    imageStage?.addEventListener("dragover", event => {
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      imageStage.classList.add("is-dragover");
    });
    imageStage?.addEventListener("dragleave", event => {
      if (!imageStage.contains(event.relatedTarget)) imageStage.classList.remove("is-dragover");
    });
    imageStage?.addEventListener("drop", event => {
      event.preventDefault();
      event.stopPropagation();
      imageStage.classList.remove("is-dragover");
      void this.#handleImageDrop(event);
    });
  }

  _onClose(options) {
    this.#closeImagePreview(false);
    clearTimeout(this.imageClickTimer);
    this.imageClickTimer = null;
    this.imagePreviewListenerController?.abort();
    if (appInstance === this) appInstance = null;
    return super._onClose(options);
  }

  #openImagePreview(sourceImage) {
    const source = safeImagePath(sourceImage?.currentSrc || sourceImage?.getAttribute("src") || "");
    if (!source) return;

    const shell = this.element?.querySelector(".questlog-shell");
    if (!shell) return;
    this.#closeImagePreview(false);

    const overlay = document.createElement("div");
    overlay.className = "questlog-image-lightbox";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", sourceImage.alt || "Bildvorschau");

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "questlog-image-lightbox-close";
    closeButton.setAttribute("aria-label", "Bildvorschau schließen");
    closeButton.title = "Schließen (Esc)";
    closeButton.textContent = "×";

    const enlargedImage = document.createElement("img");
    enlargedImage.src = source;
    enlargedImage.alt = sourceImage.alt || "Vergrößerte Bildansicht";
    enlargedImage.draggable = false;

    overlay.append(closeButton, enlargedImage);
    shell.append(overlay);

    this.imagePreviewOverlay = overlay;
    this.imagePreviewLastFocus = sourceImage;
    this.imagePreviewKeyHandler = event => {
      if (event.key === "Escape") {
        event.preventDefault();
        this.#closeImagePreview();
      }
    };
    document.addEventListener("keydown", this.imagePreviewKeyHandler);
    closeButton.addEventListener("click", () => this.#closeImagePreview());
    overlay.addEventListener("click", event => {
      if (event.target === overlay) this.#closeImagePreview();
    });
    closeButton.focus();
  }

  #closeImagePreview(restoreFocus = true) {
    this.imagePreviewOverlay?.remove();
    this.imagePreviewOverlay = null;
    if (this.imagePreviewKeyHandler) {
      document.removeEventListener("keydown", this.imagePreviewKeyHandler);
      this.imagePreviewKeyHandler = null;
    }
    const lastFocus = this.imagePreviewLastFocus;
    this.imagePreviewLastFocus = null;
    if (restoreFocus && lastFocus?.isConnected) lastFocus.focus();
  }

  static #switchTab(event, target) {
    const tab = target.dataset.tab;
    if (!TAB_CONFIG.some(entry => entry.id === tab)) return;
    this.activeTab = tab;
    this.searchTerm = "";
    this.draft = null;
    this.render();
  }

  static #selectEntry(event, target) {
    const id = normalizeId(target.dataset.id);
    if (!id) return;
    this.selectedByTab[this.activeTab] = id;
    this.draft = null;
    this.render();
  }

  static #createEntry() {
    if (this.pendingRequestId) return;
    const collection = this.activeTab === "completed" ? "quests" : this.activeTab;
    const record = {
      id: randomId(),
      title: "",
      description: "",
      status: this.activeTab === "completed" ? "completed" : "active",
      goals: [],
      rewards: ""
    };
    this.selectedByTab[this.activeTab] = record.id;
    this.draft = { tab: this.activeTab, collection, record };
    this.render();
  }

  static #applySearch(event, target) {
    const panel = target.closest(".questlog-list-panel");
    this.searchTerm = safeText(panel?.querySelector("[name='search']")?.value || "", 120);
    this.render();
  }

  static #selectImage(event, target) {
    const input = target.closest(".questlog-image-field")?.querySelector(".questlog-image-file");
    input?.click();
  }

  static #selectImageFromLibrary(event, target) {
    const field = target.closest(".questlog-image-field");
    if (!field) return;

    const current = safeImagePath(field.querySelector("[name='image']")?.value || "");
    const FilePickerClass = foundry.applications.apps.FilePicker;
    const picker = new FilePickerClass({
      type: "image",
      current,
      callback: path => QuestlogApplication.#setImagePath(field, path, "Vorhandenes Bild aus der Ablage verknüpft. Mit „Speichern“ dem Eintrag zuordnen.")
    });
    picker.render(true);
  }

  static #setImagePath(field, path, message = "Bild ausgewählt. Mit „Speichern“ dem Eintrag zuordnen.") {
    const cleanPath = safeImagePath(path);
    if (!field || !cleanPath) {
      notify("warn", "Es wurde kein gültiger Bildpfad ausgewählt.");
      return;
    }

    const valueInput = field.querySelector("[name='image']");
    const preview = field.querySelector(".questlog-image-preview");
    const placeholder = field.querySelector(".questlog-image-placeholder");
    const status = field.querySelector(".questlog-image-status");
    if (valueInput) valueInput.value = cleanPath;
    if (preview) {
      preview.src = cleanPath;
      preview.alt = "Vorschaubild des Eintrags";
      preview.hidden = false;
    }
    if (placeholder) placeholder.hidden = true;
    if (status) status.textContent = message;
  }

  static #clearImage(event, target) {
    const field = target.closest(".questlog-image-field");
    const valueInput = field?.querySelector("[name='image']");
    const preview = field?.querySelector(".questlog-image-preview");
    const placeholder = field?.querySelector(".questlog-image-placeholder");
    const status = field?.querySelector(".questlog-image-status");
    if (valueInput) valueInput.value = "";
    if (preview) {
      preview.removeAttribute("src");
      preview.hidden = true;
    }
    if (placeholder) placeholder.hidden = false;
    if (status) status.textContent = "Kein Bild ausgewählt.";
  }

  async #uploadImage(event) {
    const input = event.currentTarget;
    const file = input?.files?.[0];
    const form = input?.closest(".questlog-edit-form");
    const field = input?.closest(".questlog-image-field");
    if (!file || !form || !field) return;
    await this.#uploadImageFile(file, form, field, input);
  }

  async #uploadImageFile(file, form, field, input = null) {
    if (!file || !form || !field) return;

    const extension = IMAGE_UPLOAD_TYPES[file.type] || this.#imageExtensionFromName(file.name);
    if (!extension) {
      notify("warn", "Bitte wähle ein PNG-, JPG-, WEBP-, GIF- oder AVIF-Bild aus.");
      if (input) input.value = "";
      return;
    }
    if (file.size > MAX_IMAGE_SIZE) {
      notify("warn", "Das Bild ist größer als 10 MB. Bitte verkleinere es vor dem Upload.");
      if (input) input.value = "";
      return;
    }

    const status = field.querySelector(".questlog-image-status");
    const selectButton = field.querySelector("[data-action='selectImage']");
    const libraryButton = field.querySelector("[data-action='selectImageFromLibrary']");
    const removeButton = field.querySelector("[data-action='clearImage']");
    const saveButton = form.querySelector("[data-action='saveEntry']");

    const currentId = this.draft?.tab === this.activeTab
      ? this.draft.record.id
      : this.selectedByTab[this.activeTab];
    if (!normalizeId(currentId)) {
      notify("error", "Speichere zuerst den Eintragstitel, bevor du ein Bild hochlädst.");
      if (input) input.value = "";
      return;
    }

    const baseName = file.name
      .replace(/\.[^.]+$/, "")
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "bild";
    const fileName = `${currentId}-${Date.now()}-${baseName}.${extension}`;
    const directory = `worlds/${game.world.id}/questlog-images`;
    const uploadedPath = `${directory}/${fileName}`;

    this.isUploadingImage = true;
    if (selectButton) selectButton.disabled = true;
    if (libraryButton) libraryButton.disabled = true;
    if (removeButton) removeButton.disabled = true;
    if (saveButton) saveButton.disabled = true;
    if (status) status.textContent = "Bild wird hochgeladen …";

    try {
      const FilePickerClass = foundry.applications.apps.FilePicker;
      try {
        await FilePickerClass.createDirectory("data", directory);
      } catch (error) {
        // The folder may already exist; the subsequent upload provides the definitive result.
      }
      const mimeType = IMAGE_UPLOAD_TYPES[file.type] ? file.type : this.#mimeTypeForExtension(extension);
      const uploadFile = new File([file], fileName, { type: mimeType });
      await FilePickerClass.upload("data", directory, uploadFile, {}, { notify: false });

      QuestlogApplication.#setImagePath(field, uploadedPath, "Bild hochgeladen. Mit „Speichern“ dem Eintrag zuordnen.");
      notify("info", "Bild hochgeladen. Speichere den Eintrag, um es für die Gruppe zu verknüpfen.");
    } catch (error) {
      console.error(`${MODULE_ID} | Bild-Upload fehlgeschlagen`, error);
      if (status) status.textContent = "Upload fehlgeschlagen. Prüfe deine Datei-Upload-Berechtigung.";
      notify("error", error?.message || "Das Bild konnte nicht hochgeladen werden.");
    } finally {
      this.isUploadingImage = false;
      if (selectButton) selectButton.disabled = false;
      if (libraryButton) libraryButton.disabled = false;
      if (removeButton) removeButton.disabled = false;
      if (saveButton) saveButton.disabled = false;
      if (input) input.value = "";
    }
  }

  #imageExtensionFromName(name = "") {
    const match = String(name).toLowerCase().match(/\.(png|jpe?g|webp|gif|avif)$/);
    if (!match) return "";
    return match[1] === "jpeg" ? "jpg" : match[1];
  }

  #mimeTypeForExtension(extension) {
    return ({
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webp: "image/webp",
      gif: "image/gif",
      avif: "image/avif"
    })[extension] || "application/octet-stream";
  }

  async #handleImageDrop(event) {
    const field = event.currentTarget.closest(".questlog-image-field");
    const form = field?.closest(".questlog-edit-form");
    const files = Array.from(event.dataTransfer?.files || []);
    const imageFile = files.find(file => file.type?.startsWith("image/") || this.#imageExtensionFromName(file.name));

    if (imageFile) {
      await this.#uploadImageFile(imageFile, form, field);
      return;
    }

    try {
      const imagePath = await this.#resolveDroppedImage(event);
      if (!imagePath) {
        notify("warn", "Kein Bild erkannt. Ziehe eine Bilddatei, ein Journalbild oder wähle eine Datei aus der Ablage.");
        return;
      }
      QuestlogApplication.#setImagePath(field, imagePath, "Vorhandenes Journalbild verknüpft. Mit „Speichern“ dem Eintrag zuordnen.");
      notify("info", "Vorhandenes Bild verknüpft. Es wird nicht erneut hochgeladen.");
    } catch (error) {
      console.error(`${MODULE_ID} | Bild-Drop konnte nicht verarbeitet werden`, error);
      notify("error", "Das Bild aus dem Journal konnte nicht übernommen werden.");
    }
  }

  async #resolveDroppedImage(event) {
    const transfer = event.dataTransfer;
    const html = transfer?.getData("text/html") || "";
    if (html) {
      const parsed = new DOMParser().parseFromString(html, "text/html");
      const image = parsed.querySelector("img[src]");
      const src = safeImagePath(image?.getAttribute("src") || "");
      if (src) return src;
    }

    let dragData = {};
    try {
      const textEditor = foundry.applications?.ux?.TextEditor?.implementation
        || foundry.applications?.ux?.TextEditor
        || globalThis.TextEditor?.implementation
        || globalThis.TextEditor;
      if (textEditor?.getDragEventData) dragData = textEditor.getDragEventData(event) || {};
      if (!Object.keys(dragData).length) {
        const rawJSON = transfer?.getData("application/json");
        if (rawJSON) dragData = JSON.parse(rawJSON);
      }
    } catch (error) {
      // The drop may contain plain text or a browser file instead of Foundry document data.
    }

    const htmlUUID = html
      ? new DOMParser().parseFromString(html, "text/html").querySelector("[data-uuid]")?.getAttribute("data-uuid")
      : "";
    const uuid = safeText(dragData.uuid || dragData.documentUuid || dragData.data?.uuid || htmlUUID, 300);
    if (uuid) {
      const document = await fromUuid(uuid);
      const documentImage = this.#imagePathFromDocument(document);
      if (documentImage) return documentImage;
    }

    const directValue = dragData.src || dragData.img || dragData.image || transfer?.getData("text/uri-list") || transfer?.getData("text/plain") || "";
    const directPath = String(directValue).split(/\r?\n/).find(line => line && !line.startsWith("#"))?.trim() || "";
    if (directPath && this.#looksLikeImagePath(directPath)) return safeImagePath(directPath);
    return "";
  }

  #imagePathFromDocument(document) {
    if (!document) return "";
    const imageFromHTML = content => {
      if (typeof content !== "string" || !content) return "";
      const parsed = new DOMParser().parseFromString(content, "text/html");
      return safeImagePath(parsed.querySelector("img[src]")?.getAttribute("src") || "");
    };

    if (document.documentName === "JournalEntryPage") {
      if (document.type === "image" && document.src) return safeImagePath(document.src);
      return imageFromHTML(document.text?.content || "");
    }

    if (document.documentName === "JournalEntry") {
      const pages = Array.from(document.pages || []);
      const imagePage = pages.find(page => page.type === "image" && page.src);
      if (imagePage?.src) return safeImagePath(imagePage.src);
      for (const page of pages) {
        const embeddedImage = imageFromHTML(page.text?.content || "");
        if (embeddedImage) return embeddedImage;
      }
    }

    return safeImagePath(document.img || document.texture?.src || "");
  }

  #looksLikeImagePath(value) {
    const path = String(value).trim().split(/[?#]/)[0].toLowerCase();
    return /\.(png|jpe?g|webp|gif|avif|bmp|svg)$/.test(path) || /^https?:\/\//.test(value.trim());
  }

  static #saveEntry(event, target) {
    if (this.pendingRequestId || this.isUploadingImage) return;
    const form = target.closest(".questlog-detail-panel")?.querySelector(".questlog-edit-form");
    if (!form) return;

    const collection = this.activeTab === "completed" ? "quests" : this.activeTab;
    const formData = new FormData(form);
    const title = safeText(formData.get("title"), 120);
    if (!title) {
      notify("warn", "Bitte gib einen Titel ein.");
      return;
    }

    const id = this.draft?.tab === this.activeTab
      ? this.draft.record.id
      : this.selectedByTab[this.activeTab];
    if (!normalizeId(id)) return;

    const record = {
      id,
      title,
      description: safeText(formData.get("description"), collection === "notes" ? 20000 : 12000),
      image: safeImagePath(formData.get("image"))
    };

    if (collection === "quests") {
      record.status = ["planned", "active", "completed"].includes(formData.get("status")) ? formData.get("status") : "active";
      record.rewards = safeText(formData.get("rewards"), 4000);
      const existing = sharedState.quests.find(item => item.id === id)
        || (this.draft?.tab === this.activeTab ? this.draft.record : null);
      const existingGoals = existing?.goals || [];
      record.goals = String(formData.get("goals") || "")
        .split(/\r?\n/)
        .map(line => safeText(line, 240))
        .filter(Boolean)
        .slice(0, 40)
        .map((text, index) => {
          const previous = existingGoals.find(goal => goal.text === text) || existingGoals[index];
          return { id: previous?.id || `goal-${index + 1}`, text, done: Boolean(previous?.done) };
        });
    }

    this.#sendWrite({ operation: "upsert", collection, record });
  }


  static #toggleGoal(event, target) {
    if (this.pendingRequestId) return;
    const id = this.selectedByTab[this.activeTab];
    const goalId = normalizeId(target.dataset.goalId);
    if (!id || !goalId) return;
    const current = sharedState.quests.find(record => record.id === id);
    if (!current) return;
    const record = structuredClone(current);
    const goal = record.goals.find(entry => entry.id === goalId);
    if (!goal) return;
    goal.done = !goal.done;
    this.#sendWrite({ operation: "upsert", collection: "quests", record });
  }

  static #deleteEntry() {
    if (this.pendingRequestId) return;
    const collection = this.activeTab === "completed" ? "quests" : this.activeTab;
    const id = this.draft?.tab === this.activeTab ? this.draft.record.id : this.selectedByTab[this.activeTab];
    if (!normalizeId(id) || this.draft?.tab === this.activeTab) {
      this.draft = null;
      this.selectedByTab[this.activeTab] = null;
      this.render();
      return;
    }
    const confirmed = window.confirm("Diesen Eintrag für die gesamte Gruppe löschen?");
    if (!confirmed) return;
    this.#sendWrite({ operation: "delete", collection, id });
  }

  static #exportData() {
    const existing = this.element?.querySelector(".questlog-transfer-overlay");
    if (existing) { existing.remove(); return; }
    const overlay = document.createElement("div");
    overlay.className = "questlog-transfer-overlay";
    overlay.innerHTML = `<section class="questlog-transfer" role="dialog" aria-modal="true" aria-label="Questlog sichern und wiederherstellen">
      <h2>Sicherung &amp; Wiederherstellung</h2>
      <p>Export speichert alle Quests, Orte, Personen und Notizen als JSON. Bilddateien selbst sind nicht enthalten, nur ihre Pfade.</p>
      <div class="questlog-transfer-buttons"><button type="button" data-transfer="restore">Import</button><button type="button" data-transfer="download">JSON Download</button><button type="button" data-transfer="close">Close</button></div>
      <p>Zum Import eine Questlog-JSON-Datei auswählen oder ihren Inhalt unten einfügen. Nur die Spielleitung kann die Gruppendaten wiederherstellen.</p>
      <input type="file" accept=".json,application/json" aria-label="Questlog-Sicherung auswählen">
      <textarea aria-label="JSON-Sicherung" placeholder="Hier erscheint die Sicherung oder du fügst JSON zum Import ein."></textarea>
    </section>`;
    this.element.querySelector(".questlog-shell").append(overlay);
    const area = overlay.querySelector("textarea");
    const makeBackup = () => JSON.stringify({ exportedAt: new Date().toISOString(), module: MODULE_ID, data: sharedState }, null, 2);
    overlay.querySelector('[data-transfer="download"]').onclick = () => {
      area.value = makeBackup();
      try {
        foundry.utils.saveDataToFile(area.value, "application/json", `questlog-${new Date().toISOString().slice(0, 10)}.json`);
        notify("info", "Der Download wurde gestartet.");
      } catch (error) {
        console.error(`${MODULE_ID} | Export fehlgeschlagen`, error);
        notify("error", "Download fehlgeschlagen.");
      }
    };
    overlay.querySelector('input[type="file"]').onchange = async event => {
      const file = event.currentTarget.files?.[0];
      if (!file) return;
      if (file.size > 2_000_000) { notify("error", "Die JSON-Datei ist zu groß."); return; }
      try { area.value = await file.text(); notify("info", "Datei geladen. Prüfe sie und klicke auf „Import“."); }
      catch { notify("error", "Die Datei konnte nicht gelesen werden."); }
    };
    overlay.querySelector('[data-transfer="close"]').onclick = () => overlay.remove();
    overlay.querySelector('[data-transfer="restore"]').onclick = () => {
      if (!game.user.isGM) { notify("error", "Nur die Spielleitung darf eine Sicherung importieren."); return; }
      if (this.pendingRequestId) { notify("warn", "Bitte warte, bis die laufende Speicherung abgeschlossen ist."); return; }
      try {
        if (area.value.length > 2_000_000) throw new Error("Die JSON-Datei ist zu groß.");
        const payload = JSON.parse(area.value.replace(/^\uFEFF/, ""));
        const data = validateImport(payload);
        const counts = COLLECTIONS.map(name => data[name].length).join(" / ");
        if (!window.confirm(`Wirklich das gesamte Questlog für alle ersetzen?\n\nSicherung: ${counts} (Quests / Orte / Personen / Notizen).\nAlle bisherigen Einträge werden ersetzt. Sichere sie vorher über Export.`)) return;
        overlay.remove();
        this.selectedByTab = {};
        this.#sendWrite({ operation: "restore", localRestore: true, data: payload });
      } catch (error) {
        console.error(`${MODULE_ID} | Import fehlgeschlagen`, error);
        notify("error", error instanceof SyntaxError ? "Ungültiges JSON. Bitte eine Questlog-Sicherung auswählen." : (error?.message || "Import fehlgeschlagen."));
      }
    };
  }

  #sendWrite(payload) {
    if (!activeGMExists()) {
      notify("error", "Kein Spielleiter ist online. Das Questlog kann gerade nicht gespeichert werden.");
      return;
    }

    const requestId = randomId();
    const message = {
      type: "write",
      requestId,
      ...payload
    };

    this.pendingRequestId = requestId;
    this.pendingOperation = payload.operation;
    this.syncStatus = "pending";
    this.render();

    if (game.user.isGM) {
      enqueueHostWrite(message);
    } else {
      game.socket.emit(SOCKET_NAME, message);
    }

    window.setTimeout(() => {
      if (this.pendingRequestId !== requestId) return;
      this.pendingRequestId = null;
      this.pendingOperation = null;
      this.syncStatus = "error";
      notify("error", "Keine Speicherbestätigung vom GM erhalten. Prüfe, ob der Spielleiter noch verbunden ist.");
      this.render();
    }, 10000);
  }
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, DATA_SETTING, {
    name: "Questlog – Gruppendaten",
    hint: "Gemeinsame Daten des Questlogs. Änderungen werden durch den aktiven GM-Client gespeichert.",
    scope: "world",
    config: false,
    type: Object,
    default: emptyState(),
    restricted: true
  });

  game.settings.registerMenu(MODULE_ID, "open", {
    name: "Questlog",
    label: "Questlog öffnen",
    hint: "Öffnet das gemeinsame Questlog der Spielgruppe.",
    icon: "fa-solid fa-book-open",
    type: QuestlogApplication,
    restricted: false
  });

  game.keybindings.register(MODULE_ID, "openQuestlog", {
    name: "Questlog öffnen",
    hint: "Öffnet das gemeinsame Questlog. Die Taste lässt sich unter Einstellungen → Steuerung konfigurieren.",
    editable: [{ key: "KeyO" }],
    onDown: () => {
      if (game.keyboard?.hasFocus) return false;
      game.questlog?.toggle?.();
      return true;
    },
    restricted: false,
    repeat: false,
    precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
  });
});

Hooks.once("ready", () => {
  sharedState = normalizeState(game.settings.get(MODULE_ID, DATA_SETTING));
  game.socket.on(SOCKET_NAME, handleSocketMessage);

  // Prepare the shared image directory once through the GM client.
  if (game.user?.isGM && game.world?.id) {
    foundry.applications.apps.FilePicker.createDirectory(
      "data",
      `worlds/${game.world.id}/questlog-images`
    ).catch(() => {
      // The directory may already exist or file storage may be read-only.
    });
  }

  // Ask the active GM for the authoritative world snapshot.
  game.socket.emit(SOCKET_NAME, {
    type: "request-state",
    requestId: randomId()
  });

  game.questlog = {
    open: openQuestlog,
    toggle: toggleQuestlog,
    getData: () => structuredClone(sharedState)
  };

  console.info(`${MODULE_ID} | Questlog ${game.modules.get(MODULE_ID)?.version || ""} bereit.`);
});
