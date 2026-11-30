const MODULE_ID = "questlog";
const SOCKET_NAME = `module.${MODULE_ID}`;
const DATA_SETTING = "sharedData";
const DATA_VERSION = 1;
const MAX_RECORDS_PER_COLLECTION = 500;
const MAX_TOTAL_JSON_LENGTH = 900_000;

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
  if (!COLLECTIONS.includes(collection)) throw new Error("Ungültiger Questlog-Bereich.");

  const current = normalizeState(game.settings.get(MODULE_ID, DATA_SETTING));
  const next = structuredClone(current);

  if (operation === "upsert") {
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
      exportData: this.#exportData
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
      revision: sharedState.revision || 0
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.element?.querySelector(".questlog-edit-form")?.addEventListener("submit", event => {
      event.preventDefault();
    }, { once: true });
  }

  _onClose(options) {
    if (appInstance === this) appInstance = null;
    return super._onClose(options);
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

  static #saveEntry(event, target) {
    if (this.pendingRequestId) return;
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
      description: safeText(formData.get("description"), collection === "notes" ? 20000 : 12000)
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
    const payload = {
      exportedAt: new Date().toISOString(),
      module: MODULE_ID,
      data: sharedState
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `questlog-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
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
});

Hooks.once("ready", () => {
  sharedState = normalizeState(game.settings.get(MODULE_ID, DATA_SETTING));
  game.socket.on(SOCKET_NAME, handleSocketMessage);

  // Ask the active GM for the authoritative world snapshot.
  game.socket.emit(SOCKET_NAME, {
    type: "request-state",
    requestId: randomId()
  });

  game.questlog = {
    open: () => new QuestlogApplication().render({ force: true }),
    getData: () => structuredClone(sharedState)
  };

  console.info(`${MODULE_ID} | Questlog ${game.modules.get(MODULE_ID)?.version || ""} bereit.`);
});
