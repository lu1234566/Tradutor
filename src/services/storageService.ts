import type {
  AdaptedExpression,
  ChatMessage,
  CulturalAdaptation,
  LanguageCode,
  SourceLanguage,
  TranslationMode,
  TranslationTone,
} from "./geminiService";

export type EntryStatus = "Rascunho" | "Revisado" | "Final";

export interface Project {
  id: string;
  name: string;
  description?: string;
  sourceLanguage?: SourceLanguage;
  targetLanguage?: LanguageCode;
  createdAt: number;
  updatedAt: number;
  entryCount: number;
  lastOpenedEntryId?: string;
}

export interface TranslationEntry {
  id: string;
  projectId: string;
  title: string;
  sourceText: string;
  translatedText: string;
  sourceLanguage: SourceLanguage;
  targetLanguage: LanguageCode;
  translationMode: TranslationMode;
  tone: TranslationTone;
  culturalAdaptation: CulturalAdaptation;
  preserveProperNames: boolean;
  showTranslatorNotes: boolean;
  translatorNotes: string[];
  adaptedExpressions: AdaptedExpression[];
  translationStrategy?: string;
  toneDetected?: string;
  status: EntryStatus;
  chatHistory: ChatMessage[];
  createdAt: number;
  updatedAt: number;
  manuallyEdited: boolean;
}

type NewProject = Pick<Project, "name"> & Partial<Pick<Project, "description" | "sourceLanguage" | "targetLanguage">>;
type ProjectUpdates = Partial<Omit<Project, "id" | "createdAt" | "entryCount">>;
type NewEntry = Partial<Omit<TranslationEntry, "id" | "projectId" | "createdAt" | "updatedAt">>;
type EntryUpdates = Partial<Omit<TranslationEntry, "id" | "projectId" | "createdAt">>;

interface StorageState {
  version: 2;
  projects: Project[];
  entries: TranslationEntry[];
}

const STORAGE_KEY = "tlc_storage_v2";
const LEGACY_PROJECTS_KEY = "tlc_projects";
const LEGACY_ENTRIES_KEY = "tlc_entries";
const EMPTY_STATE: StorageState = {version: 2, projects: [], entries: []};

const LANGUAGE_MIGRATION: Record<string, SourceLanguage> = {
  auto: "auto",
  "pt-BR": "pt-BR",
  "Português (Brasil)": "pt-BR",
  en: "en",
  English: "en",
  es: "es",
  Español: "es",
  fr: "fr",
  Français: "fr",
  it: "it",
  Italiano: "it",
  de: "de",
  Deutsch: "de",
  ja: "ja",
  Japanese: "ja",
  ko: "ko",
  Korean: "ko",
};

export class StorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "StorageError";
  }
}

class StorageService {
  private warning: string | null = null;

  listProjects(): Project[] {
    return this.readState().projects
      .map((project) => ({...project}))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getProject(id: string): Project | undefined {
    return this.readState().projects.find((project) => project.id === id);
  }

  createProject(data: NewProject): Project {
    const state = this.readState();
    const now = Date.now();
    const project: Project = {
      id: createId(),
      name: cleanText(data.name) || "Novo Projeto",
      description: cleanOptionalText(data.description),
      sourceLanguage: normalizeSourceLanguage(data.sourceLanguage),
      targetLanguage: normalizeTargetLanguage(data.targetLanguage),
      createdAt: now,
      updatedAt: now,
      entryCount: 0,
    };
    state.projects.push(project);
    this.writeState(state);
    return {...project};
  }

  updateProject(id: string, updates: ProjectUpdates): Project {
    const state = this.readState();
    const index = state.projects.findIndex((project) => project.id === id);
    const existing = state.projects[index];
    if (!existing) throw new StorageError("Projeto não encontrado.");

    const project: Project = {
      ...existing,
      name: updates.name === undefined ? existing.name : cleanText(updates.name) || existing.name,
      description: updates.description === undefined ? existing.description : cleanOptionalText(updates.description),
      sourceLanguage: updates.sourceLanguage === undefined ? existing.sourceLanguage : normalizeSourceLanguage(updates.sourceLanguage),
      targetLanguage: updates.targetLanguage === undefined ? existing.targetLanguage : normalizeTargetLanguage(updates.targetLanguage),
      lastOpenedEntryId: updates.lastOpenedEntryId === undefined ? existing.lastOpenedEntryId : cleanOptionalText(updates.lastOpenedEntryId),
      updatedAt: Date.now(),
      entryCount: state.entries.filter((entry) => entry.projectId === id).length,
    };
    state.projects[index] = project;
    this.writeState(state);
    return {...project};
  }

  deleteProject(id: string): void {
    const state = this.readState();
    state.projects = state.projects.filter((project) => project.id !== id);
    state.entries = state.entries.filter((entry) => entry.projectId !== id);
    this.writeState(state);
  }

  listAllEntries(): TranslationEntry[] {
    return this.readState().entries
      .map(cloneEntry)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  listEntriesByProject(projectId: string): TranslationEntry[] {
    return this.listAllEntries().filter((entry) => entry.projectId === projectId);
  }

  getEntry(id: string): TranslationEntry | undefined {
    const entry = this.readState().entries.find((candidate) => candidate.id === id);
    return entry ? cloneEntry(entry) : undefined;
  }

  createEntry(projectId: string, data: NewEntry): TranslationEntry {
    const state = this.readState();
    const projectIndex = state.projects.findIndex((project) => project.id === projectId);
    const project = state.projects[projectIndex];
    if (!project) throw new StorageError("Selecione um projeto válido antes de salvar.");

    const now = Date.now();
    const entry = normalizeEntry({
      ...data,
      id: createId(),
      projectId,
      createdAt: now,
      updatedAt: now,
    });
    state.entries.push(entry);
    state.projects[projectIndex] = {
      ...project,
      entryCount: state.entries.filter((item) => item.projectId === projectId).length,
      lastOpenedEntryId: entry.id,
      updatedAt: now,
    };
    this.writeState(state);
    return cloneEntry(entry);
  }

  updateEntry(id: string, updates: EntryUpdates): TranslationEntry {
    const state = this.readState();
    const index = state.entries.findIndex((entry) => entry.id === id);
    const existing = state.entries[index];
    if (!existing) throw new StorageError("Tradução não encontrada.");

    const updated = normalizeEntry({
      ...existing,
      ...updates,
      id: existing.id,
      projectId: existing.projectId,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
    });
    state.entries[index] = updated;

    const projectIndex = state.projects.findIndex((project) => project.id === updated.projectId);
    const project = state.projects[projectIndex];
    if (project) {
      state.projects[projectIndex] = {
        ...project,
        updatedAt: updated.updatedAt,
        lastOpenedEntryId: updated.id,
        entryCount: state.entries.filter((entry) => entry.projectId === updated.projectId).length,
      };
    }

    this.writeState(state);
    return cloneEntry(updated);
  }

  deleteEntry(id: string): void {
    const state = this.readState();
    const existing = state.entries.find((entry) => entry.id === id);
    if (!existing) return;

    state.entries = state.entries.filter((entry) => entry.id !== id);
    const projectIndex = state.projects.findIndex((project) => project.id === existing.projectId);
    const project = state.projects[projectIndex];
    if (project) {
      const remaining = state.entries.filter((entry) => entry.projectId === existing.projectId);
      state.projects[projectIndex] = {
        ...project,
        entryCount: remaining.length,
        lastOpenedEntryId: project.lastOpenedEntryId === id ? remaining[0]?.id : project.lastOpenedEntryId,
        updatedAt: Date.now(),
      };
    }
    this.writeState(state);
  }

  duplicateEntry(id: string): TranslationEntry {
    const entry = this.getEntry(id);
    if (!entry) throw new StorageError("Tradução não encontrada.");
    return this.createEntry(entry.projectId, {
      ...entry,
      title: `${entry.title} (Cópia)`,
      status: "Rascunho",
      manuallyEdited: false,
      translatorNotes: [...entry.translatorNotes],
      adaptedExpressions: entry.adaptedExpressions.map((item) => ({...item})),
      chatHistory: entry.chatHistory.map((message) => ({...message})),
    });
  }

  search(query: string): {projects: Project[]; entries: TranslationEntry[]} {
    const normalizedQuery = query.trim().toLocaleLowerCase("pt-BR");
    if (!normalizedQuery) return {projects: [], entries: []};
    const state = this.readState();
    return {
      projects: state.projects.filter((project) =>
        project.name.toLocaleLowerCase("pt-BR").includes(normalizedQuery)
        || project.description?.toLocaleLowerCase("pt-BR").includes(normalizedQuery),
      ),
      entries: state.entries.filter((entry) =>
        entry.title.toLocaleLowerCase("pt-BR").includes(normalizedQuery)
        || entry.sourceText.toLocaleLowerCase("pt-BR").includes(normalizedQuery)
        || entry.translatedText.toLocaleLowerCase("pt-BR").includes(normalizedQuery),
      ).map(cloneEntry),
    };
  }

  consumeWarning(): string | null {
    const value = this.warning;
    this.warning = null;
    return value;
  }

  private readState(): StorageState {
    const storage = getStorage();
    const current = storage.getItem(STORAGE_KEY);
    if (current !== null) {
      try {
        const parsed: unknown = JSON.parse(current);
        const normalized = normalizeState(parsed);
        if (JSON.stringify(parsed) !== JSON.stringify(normalized)) {
          try {
            storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
            this.warning = "Os dados locais foram reparados e atualizados para o formato atual.";
          } catch {
            this.warning = "Os dados locais foram reparados em memória, mas o navegador não permitiu salvar o reparo.";
          }
        }
        return normalized;
      } catch {
        this.backupCorruptData(storage, current);
        this.warning = "Os dados locais estavam corrompidos. Uma cópia de recuperação foi preservada e o aplicativo iniciou vazio.";
        return structuredClone(EMPTY_STATE);
      }
    }

    const legacyProjects = safeParseArray(storage.getItem(LEGACY_PROJECTS_KEY));
    const legacyEntries = safeParseArray(storage.getItem(LEGACY_ENTRIES_KEY));
    if (!legacyProjects.length && !legacyEntries.length) return structuredClone(EMPTY_STATE);

    const migrated = normalizeState({projects: legacyProjects, entries: legacyEntries});
    try {
      this.writeState(migrated);
      this.warning = "Seus projetos foram migrados para o formato de armazenamento atual.";
    } catch {
      this.warning = "Os projetos antigos foram carregados, mas não foi possível concluir a migração local.";
    }
    return migrated;
  }

  private writeState(state: StorageState): void {
    const normalized = normalizeState(state);
    try {
      getStorage().setItem(STORAGE_KEY, JSON.stringify(normalized));
    } catch (error) {
      throw new StorageError(
        "Não foi possível salvar no navegador. Verifique o espaço disponível ou as permissões de armazenamento.",
        {cause: error},
      );
    }
  }

  private backupCorruptData(storage: Storage, raw: string): void {
    try {
      storage.setItem(`${STORAGE_KEY}_corrupt_backup`, raw);
    } catch {
      // Se a cota já estiver esgotada, preservar a aplicação funcional é a única opção segura.
    }
  }
}

function normalizeState(value: unknown): StorageState {
  const record = isRecord(value) ? value : {};
  const rawProjects = Array.isArray(record.projects) ? record.projects : [];
  const rawEntries = Array.isArray(record.entries) ? record.entries : [];
  const usedProjectIds = new Set<string>();
  const projects = rawProjects.map((item) => normalizeProject(item, usedProjectIds));
  const usedEntryIds = new Set<string>();
  const entries = rawEntries.map((item) => normalizeEntry(item, usedEntryIds));

  const projectIds = new Set(projects.map((project) => project.id));
  const orphaned = entries.filter((entry) => !projectIds.has(entry.projectId));
  if (orphaned.length) {
    const recoveryId = createUniqueId(usedProjectIds);
    const now = Date.now();
    projects.push({
      id: recoveryId,
      name: "Projeto recuperado",
      description: "Traduções recuperadas de dados locais sem projeto correspondente.",
      createdAt: now,
      updatedAt: now,
      entryCount: orphaned.length,
    });
    orphaned.forEach((entry) => {
      entry.projectId = recoveryId;
    });
  }

  for (const project of projects) {
    const projectEntries = entries.filter((entry) => entry.projectId === project.id);
    project.entryCount = projectEntries.length;
    if (project.lastOpenedEntryId && !projectEntries.some((entry) => entry.id === project.lastOpenedEntryId)) {
      project.lastOpenedEntryId = projectEntries[0]?.id;
    }
  }

  return {version: 2, projects, entries};
}

function normalizeProject(value: unknown, usedIds = new Set<string>()): Project {
  const record = isRecord(value) ? value : {};
  const createdAt = validTimestamp(record.createdAt) ?? Date.now();
  return {
    id: normalizeId(record.id, usedIds),
    name: cleanText(record.name) || "Projeto sem título",
    description: cleanOptionalText(record.description),
    sourceLanguage: normalizeSourceLanguage(record.sourceLanguage),
    targetLanguage: normalizeTargetLanguage(record.targetLanguage),
    createdAt,
    updatedAt: validTimestamp(record.updatedAt) ?? createdAt,
    entryCount: 0,
    lastOpenedEntryId: cleanOptionalText(record.lastOpenedEntryId),
  };
}

function normalizeEntry(value: unknown, usedIds = new Set<string>()): TranslationEntry {
  const record = isRecord(value) ? value : {};
  const createdAt = validTimestamp(record.createdAt) ?? Date.now();
  const sourceLanguage = normalizeSourceLanguage(record.sourceLanguage) ?? "auto";
  return {
    id: normalizeId(record.id, usedIds),
    projectId: cleanText(record.projectId),
    title: cleanText(record.title) || "Nova Tradução",
    sourceText: typeof record.sourceText === "string" ? record.sourceText : "",
    translatedText: typeof record.translatedText === "string" ? record.translatedText : "",
    sourceLanguage,
    targetLanguage: normalizeTargetLanguage(record.targetLanguage) ?? "pt-BR",
    translationMode: isOneOf(record.translationMode, ["Literal", "Equilibrado", "Literário Adaptado"] as const) ? record.translationMode : "Equilibrado",
    tone: isOneOf(record.tone, ["Neutro", "Formal", "Coloquial", "Poético", "Juvenil", "Narrativo"] as const) ? record.tone : "Neutro",
    culturalAdaptation: isOneOf(record.culturalAdaptation, ["Mínima", "Moderada", "Alta"] as const) ? record.culturalAdaptation : "Moderada",
    preserveProperNames: typeof record.preserveProperNames === "boolean" ? record.preserveProperNames : true,
    showTranslatorNotes: typeof record.showTranslatorNotes === "boolean" ? record.showTranslatorNotes : true,
    translatorNotes: cleanStringArray(record.translatorNotes),
    adaptedExpressions: cleanAdaptedExpressions(record.adaptedExpressions),
    translationStrategy: cleanOptionalText(record.translationStrategy),
    toneDetected: cleanOptionalText(record.toneDetected),
    status: isOneOf(record.status, ["Rascunho", "Revisado", "Final"] as const) ? record.status : "Rascunho",
    chatHistory: cleanChatHistory(record.chatHistory),
    createdAt,
    updatedAt: validTimestamp(record.updatedAt) ?? createdAt,
    manuallyEdited: record.manuallyEdited === true,
  };
}

function normalizeSourceLanguage(value: unknown): SourceLanguage | undefined {
  return typeof value === "string" ? LANGUAGE_MIGRATION[value] : undefined;
}

function normalizeTargetLanguage(value: unknown): LanguageCode | undefined {
  const language = normalizeSourceLanguage(value);
  return language && language !== "auto" ? language : undefined;
}

function cleanAdaptedExpressions(value: unknown): AdaptedExpression[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): AdaptedExpression[] => {
    if (!isRecord(item)) return [];
    const original = cleanOptionalText(item.original);
    const adapted = cleanOptionalText(item.adapted);
    const explanation = cleanOptionalText(item.explanation);
    return original && adapted && explanation ? [{original, adapted, explanation}] : [];
  });
}

function cleanChatHistory(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): ChatMessage[] => {
    if (!isRecord(item) || (item.role !== "user" && item.role !== "model") || typeof item.text !== "string") return [];
    return [{role: item.role, text: item.text}];
  });
}

function cleanStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanOptionalText(value: unknown): string | undefined {
  const text = cleanText(value);
  return text || undefined;
}

function validTimestamp(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isOneOf<const T extends readonly string[]>(value: unknown, values: T): value is T[number] {
  return typeof value === "string" && values.includes(value as T[number]);
}

function normalizeId(value: unknown, usedIds: Set<string>): string {
  const candidate = cleanText(value);
  if (candidate && !usedIds.has(candidate)) {
    usedIds.add(candidate);
    return candidate;
  }
  return createUniqueId(usedIds);
}

function createUniqueId(usedIds: Set<string>): string {
  let id = createId();
  while (usedIds.has(id)) id = createId();
  usedIds.add(id);
  return id;
}

function createId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `tlc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function cloneEntry(entry: TranslationEntry): TranslationEntry {
  return {
    ...entry,
    translatorNotes: [...entry.translatorNotes],
    adaptedExpressions: entry.adaptedExpressions.map((item) => ({...item})),
    chatHistory: entry.chatHistory.map((message) => ({...message})),
  };
}

function getStorage(): Storage {
  if (typeof localStorage === "undefined") {
    throw new StorageError("O armazenamento local não está disponível neste ambiente.");
  }
  return localStorage;
}

function safeParseArray(raw: string | null): unknown[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const storageService = new StorageService();
