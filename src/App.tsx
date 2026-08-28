import React, {lazy, Suspense, useEffect, useRef, useState} from "react";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  FolderOpen,
  Menu,
  MessageCircle,
  Settings,
  X,
} from "lucide-react";
import {AnimatePresence, motion} from "motion/react";
import {Footer} from "./components/layout/Footer";
import {Header} from "./components/layout/Header";
import {Onboarding} from "./components/layout/Onboarding";
import {Sidebar} from "./components/layout/Sidebar";
import {ConfirmationModal} from "./components/ui/ConfirmationModal";
import {ChatTab} from "./components/workspace/ChatTab";
import {ProjectManager} from "./components/workspace/ProjectManager";
import {SaveModal} from "./components/workspace/SaveModal";
import {TranslationWorkspace} from "./components/workspace/TranslationWorkspace";
import {TranslatorNotes} from "./components/workspace/TranslatorNotes";
import {
  buildDocumentProgressState,
  handleDocumentTranslationFailure,
  splitLargeDocumentIntoChunks,
} from "./services/documentService";
import type {DocumentChunk, DocumentMetadata} from "./services/documentService";
import {
  buildTranslationChatPrompt,
  callChatModel,
  translateText,
  translateTextFallback,
} from "./services/geminiService";
import type {AdaptedExpression, ChatMessage, TranslationResult, TranslationSettings} from "./services/geminiService";
import {storageService} from "./services/storageService";
import type {EntryStatus, Project, TranslationEntry} from "./services/storageService";
import {viewService} from "./services/viewService";
import type {ViewPreferences} from "./services/viewService";
import {cn} from "./utils";

const ExportModal = lazy(() => import("./components/workspace/ExportModal").then((module) => ({default: module.ExportModal})));

const DEFAULT_SETTINGS: TranslationSettings = {
  sourceLanguage: "auto",
  targetLanguage: "pt-BR",
  mode: "Equilibrado",
  tone: "Neutro",
  culturalAdaptation: "Moderada",
  preserveNames: true,
  showNotes: true,
};

type MobileTab = "translate" | "chat" | "notes" | "projects";
type Toast = {message: string; type: "success" | "error" | "info"};

export default function App() {
  const [mobileActiveTab, setMobileActiveTab] = useState<MobileTab>("translate");
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [viewPrefs, setViewPrefs] = useState<ViewPreferences>(() => viewService.loadPreferences());
  const [settings, setSettings] = useState<TranslationSettings>(DEFAULT_SETTINGS);
  const [originalText, setOriginalText] = useState("");
  const [translatedText, setTranslatedText] = useState("");
  const [entryTitle, setEntryTitle] = useState("");
  const [detectedLanguage, setDetectedLanguage] = useState<string>();
  const [isTranslating, setIsTranslating] = useState(false);
  const [progressMessage, setProgressMessage] = useState("");
  const [translationProgress, setTranslationProgress] = useState(0);
  const [translationBlocks, setTranslationBlocks] = useState<DocumentChunk[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [adaptedExpressions, setAdaptedExpressions] = useState<AdaptedExpression[]>([]);
  const [translationStrategy, setTranslationStrategy] = useState("");
  const [toneDetected, setToneDetected] = useState("");
  const [manuallyEdited, setManuallyEdited] = useState(false);
  const [translationOutdated, setTranslationOutdated] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [isProjectManagerOpen, setIsProjectManagerOpen] = useState(false);
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isConfirmationOpen, setIsConfirmationOpen] = useState(false);
  const [recentEntries, setRecentEntries] = useState<TranslationEntry[]>(() => safeListEntries());
  const [showOnboarding, setShowOnboarding] = useState(() => !safeStorageGet("hasSeenOnboarding"));
  const [exportData, setExportData] = useState<{
    entry?: TranslationEntry;
    project?: Project;
    allEntries?: TranslationEntry[];
  }>({});
  const [currentEntryId, setCurrentEntryId] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const translationRunRef = useRef(0);
  const translationInFlightRef = useRef(false);
  const chatRunRef = useRef(0);

  useEffect(() => {
    const warning = storageService.consumeWarning();
    if (warning) setToast({message: warning, type: "info"});
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4_000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const showToast = (message: string, type: Toast["type"] = "success") => {
    setToast({message, type});
  };

  const refreshRecentEntries = () => {
    setRecentEntries(safeListEntries());
  };

  const updateViewPrefs = (newPrefs: Partial<ViewPreferences>) => {
    setViewPrefs((current) => {
      const updated = {...current, ...newPrefs};
      if (!viewService.savePreferences(updated)) {
        showToast("A preferência visual foi aplicada, mas não pôde ser salva no navegador.", "info");
      }
      return updated;
    });
  };

  const handleSettingsChange = <Key extends keyof TranslationSettings>(
    key: Key,
    value: TranslationSettings[Key],
  ) => {
    setSettings((current) => ({...current, [key]: value}));
    setHasUnsavedChanges(true);
    if (translatedText) setTranslationOutdated(true);
  };

  const handleResetSettings = () => {
    setSettings(DEFAULT_SETTINGS);
    setHasUnsavedChanges(true);
    if (translatedText) setTranslationOutdated(true);
  };

  const handleOriginalTextChange = (text: string) => {
    setOriginalText(text);
    setHasUnsavedChanges(true);
    if (translatedText) setTranslationOutdated(true);
  };

  const handleTranslatedTextChange = (text: string) => {
    setTranslatedText(text);
    setManuallyEdited(true);
    setHasUnsavedChanges(true);
  };

  const handleTranslate = async (textOverride?: string): Promise<void> => {
    if (translationInFlightRef.current) return;
    const textToTranslate = textOverride ?? originalText;
    if (!textToTranslate.trim()) {
      setError("Insira um trecho para iniciar a tradução.");
      return;
    }

    const runId = ++translationRunRef.current;
    translationInFlightRef.current = true;
    setIsTranslating(true);
    setError(null);
    setTranslationProgress(0);
    setTranslationBlocks([]);

    try {
      if (textToTranslate.length > 4_000) {
        const chunks = splitLargeDocumentIntoChunks(textToTranslate, 4_000);
        const translatedChunks: Array<string | undefined> = new Array(chunks.length);
        const failedMessages: Array<string | undefined> = new Array(chunks.length);
        const allNotes: string[] = [];
        const allAdapted: AdaptedExpression[] = [];
        let detected: string | undefined;
        let lastStrategy = "";
        let lastTone = "";
        let successfulCount = 0;
        setTranslationBlocks(chunks);

        for (let index = 0; index < chunks.length; index += 1) {
          const chunk = chunks[index];
          if (!chunk) continue;
          ensureCurrentRun(runId, translationRunRef);
          setTranslationProgress(buildDocumentProgressState(index, chunks.length, "Processando bloco").percentage);
          setTranslationBlocks((current) => current.map((item, itemIndex) =>
            itemIndex === index ? {...item, status: "translating", attempts: 0} : item,
          ));

          let result: TranslationResult | undefined;
          let lastError = "Falha desconhecida.";
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              setTranslationBlocks((current) => current.map((item, itemIndex) =>
                itemIndex === index
                  ? {...item, status: attempt === 0 ? "translating" : "retrying", attempts: attempt + 1}
                  : item,
              ));
              const progress = (message: string) => {
                if (runId === translationRunRef.current) {
                  setProgressMessage(`Bloco ${index + 1} de ${chunks.length}: ${message}`);
                }
              };
              result = attempt === 0
                ? await translateText(chunk.text, settings, progress)
                : await translateTextFallback(chunk.text, settings);
              ensureCurrentRun(runId, translationRunRef);

              const sourceParagraphs = countParagraphs(chunk.text);
              const targetParagraphs = countParagraphs(result.translatedText);
              if (attempt === 0 && sourceParagraphs > 1 && targetParagraphs < sourceParagraphs) {
                result = undefined;
                continue;
              }
              break;
            } catch (caught) {
              ensureCurrentRun(runId, translationRunRef);
              lastError = caught instanceof Error ? caught.message : "Falha ao traduzir este bloco.";
            }
          }

          if (result) {
            translatedChunks[index] = result.translatedText;
            allNotes.push(...result.notes);
            allAdapted.push(...result.adaptedExpressions);
            detected ??= result.detectedLanguage;
            lastStrategy = result.translationStrategy || lastStrategy;
            lastTone = result.toneDetected || lastTone;
            successfulCount += 1;
            setTranslationBlocks((current) => current.map((item, itemIndex) =>
              itemIndex === index ? {...item, status: "success", translatedText: result?.translatedText} : item,
            ));
          } else {
            failedMessages[index] = lastError;
            handleDocumentTranslationFailure(new Error(lastError), {index, total: chunks.length});
            setTranslationBlocks((current) => current.map((item, itemIndex) =>
              itemIndex === index ? {...item, status: "failed", error: lastError} : item,
            ));
          }
          setTranslationProgress(buildDocumentProgressState(index + 1, chunks.length, "Processando bloco").percentage);
        }

        ensureCurrentRun(runId, translationRunRef);
        if (!successfulCount) throw new Error("Nenhum bloco pôde ser traduzido. A tradução anterior foi preservada.");

        const finalTranslation = chunks.map((chunk, index) => {
          const translated = translatedChunks[index];
          const content = translated ?? `[Bloco ${index + 1} não traduzido: ${failedMessages[index] ?? "erro desconhecido"}]`;
          return `${content}${chunk.suffix}`;
        }).join("");
        applyTranslationResult({
          translatedText: finalTranslation,
          detectedLanguage: detected,
          notes: Array.from(new Set(allNotes)),
          adaptedExpressions: deduplicateAdaptations(allAdapted),
          translationStrategy: lastStrategy,
          toneDetected: lastTone,
        });

        if (successfulCount < chunks.length) {
          setError(`${chunks.length - successfulCount} bloco(s) falharam e foram marcados no resultado. Não exporte sem revisar.`);
          showToast("Tradução parcial concluída; revise os blocos marcados.", "info");
        } else {
          showToast("Tradução concluída.");
        }
      } else {
        setProgressMessage("Analisando contexto e estrutura...");
        setTranslationProgress(25);
        let result = await translateText(textToTranslate, settings, (message) => {
          if (runId === translationRunRef.current) setProgressMessage(message);
        });
        ensureCurrentRun(runId, translationRunRef);

        if (countParagraphs(textToTranslate) > 1 && countParagraphs(result.translatedText) < countParagraphs(textToTranslate)) {
          setProgressMessage("Refazendo a tradução para preservar os parágrafos...");
          result = await translateTextFallback(textToTranslate, settings);
          ensureCurrentRun(runId, translationRunRef);
        }
        setTranslationProgress(100);
        applyTranslationResult(result);
        showToast("Tradução concluída.");
      }

      setManuallyEdited(false);
      setTranslationOutdated(false);
      setHasUnsavedChanges(true);
    } catch (caught) {
      if (caught instanceof CancelledRunError) return;
      console.error("Falha na tradução:", caught);
      const message = caught instanceof Error ? caught.message : "Erro inesperado na tradução.";
      setError(message);
      showToast("A tradução falhou; o resultado anterior foi preservado.", "error");
    } finally {
      if (runId === translationRunRef.current) {
        translationInFlightRef.current = false;
        setIsTranslating(false);
        setProgressMessage("");
        setTranslationProgress(0);
      }
    }
  };

  const applyTranslationResult = (result: TranslationResult) => {
    setTranslatedText(result.translatedText);
    setDetectedLanguage(result.detectedLanguage);
    setNotes(result.notes);
    setAdaptedExpressions(result.adaptedExpressions);
    setTranslationStrategy(result.translationStrategy ?? "");
    setToneDetected(result.toneDetected ?? "");
  };

  const handleChatSubmit = async (message: string) => {
    const cleaned = message.trim();
    if (!cleaned || isChatLoading) return;
    const runId = ++chatRunRef.current;
    const userMessage: ChatMessage = {role: "user", text: cleaned.slice(0, 4_000)};
    const historyWithUser = [...chatMessages, userMessage];
    setChatMessages(historyWithUser);
    setIsChatLoading(true);
    setHasUnsavedChanges(true);

    try {
      const prompt = buildTranslationChatPrompt({
        sourceText: originalText,
        currentTranslation: translatedText,
        settings,
        notes,
        history: chatMessages,
      }, userMessage.text);
      const response = await callChatModel(prompt);
      if (runId !== chatRunRef.current) return;
      setChatMessages([...historyWithUser, {role: "model", text: response}]);
    } catch (caught) {
      if (runId !== chatRunRef.current) return;
      console.error("Falha no chat:", caught);
      setChatMessages([...historyWithUser, {
        role: "model",
        text: caught instanceof Error ? caught.message : "Não foi possível responder agora.",
      }]);
      showToast("O assistente não conseguiu responder.", "error");
    } finally {
      if (runId === chatRunRef.current) setIsChatLoading(false);
    }
  };

  const handleSaveClick = () => {
    if (!originalText.trim() && !translatedText.trim()) {
      showToast("Não há conteúdo para salvar.", "error");
      return;
    }
    if (!currentEntryId) {
      setIsSaveModalOpen(true);
      return;
    }

    try {
      const updated = storageService.updateEntry(currentEntryId, currentEntryUpdates());
      setEntryTitle(updated.title);
      setHasUnsavedChanges(false);
      refreshRecentEntries();
      showToast("Alterações salvas.");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "Não foi possível salvar.", "error");
    }
  };

  const handleSaveToProject = (projectId: string, title: string, status: EntryStatus) => {
    try {
      const entry = storageService.createEntry(projectId, {...currentEntryUpdates(), title, status});
      setCurrentEntryId(entry.id);
      setEntryTitle(entry.title);
      setIsSaveModalOpen(false);
      setHasUnsavedChanges(false);
      refreshRecentEntries();
      showToast("Tradução salva no projeto.");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "Não foi possível salvar.", "error");
    }
  };

  const currentEntryUpdates = () => ({
    title: entryTitle.trim() || "Tradução sem título",
    sourceText: originalText,
    translatedText,
    translatorNotes: notes,
    adaptedExpressions,
    translationStrategy,
    toneDetected,
    chatHistory: chatMessages,
    sourceLanguage: settings.sourceLanguage,
    targetLanguage: settings.targetLanguage,
    translationMode: settings.mode,
    tone: settings.tone,
    culturalAdaptation: settings.culturalAdaptation,
    preserveProperNames: settings.preserveNames,
    showTranslatorNotes: settings.showNotes,
    manuallyEdited,
  });

  const handleLoadEntry = (entry: TranslationEntry) => {
    cancelActiveWork();
    setOriginalText(entry.sourceText);
    setTranslatedText(entry.translatedText);
    setEntryTitle(entry.title);
    setNotes(entry.translatorNotes);
    setAdaptedExpressions(entry.adaptedExpressions);
    setTranslationStrategy(entry.translationStrategy ?? "");
    setToneDetected(entry.toneDetected ?? "");
    setChatMessages(entry.chatHistory);
    setSettings({
      sourceLanguage: entry.sourceLanguage,
      targetLanguage: entry.targetLanguage,
      mode: entry.translationMode,
      tone: entry.tone,
      culturalAdaptation: entry.culturalAdaptation,
      preserveNames: entry.preserveProperNames,
      showNotes: entry.showTranslatorNotes,
    });
    setManuallyEdited(entry.manuallyEdited);
    setTranslationOutdated(false);
    setDetectedLanguage(undefined);
    setError(null);
    setCurrentEntryId(entry.id);
    setIsProjectManagerOpen(false);
    setHasUnsavedChanges(false);
    setMobileActiveTab("translate");
    showToast(`Tradução “${entry.title}” carregada.`);
  };

  const handleOpenExport = (entry?: TranslationEntry, project?: Project, allEntries?: TranslationEntry[]) => {
    if (entry || allEntries) {
      setExportData({entry, project, allEntries});
      setIsExportModalOpen(true);
      return;
    }
    if (!originalText && !translatedText) {
      showToast("Não há conteúdo para exportar.", "error");
      return;
    }

    let persisted: TranslationEntry | undefined;
    let persistedProject: Project | undefined;
    try {
      persisted = currentEntryId ? storageService.getEntry(currentEntryId) : undefined;
      persistedProject = persisted ? storageService.getProject(persisted.projectId) : undefined;
    } catch {
      // A exportação do estado atual continua disponível mesmo sem acesso ao armazenamento.
    }
    const now = Date.now();
    const temporaryEntry: TranslationEntry = {
      id: persisted?.id ?? "temp-export",
      projectId: persisted?.projectId ?? "",
      status: persisted?.status ?? "Rascunho",
      createdAt: persisted?.createdAt ?? now,
      updatedAt: now,
      ...currentEntryUpdates(),
    };
    setExportData({entry: temporaryEntry, project: persistedProject});
    setIsExportModalOpen(true);
  };

  const confirmClear = () => {
    cancelActiveWork();
    setOriginalText("");
    setTranslatedText("");
    setEntryTitle("");
    setDetectedLanguage(undefined);
    setNotes([]);
    setAdaptedExpressions([]);
    setTranslationStrategy("");
    setToneDetected("");
    setChatMessages([]);
    setTranslationBlocks([]);
    setError(null);
    setCurrentEntryId(null);
    setManuallyEdited(false);
    setTranslationOutdated(false);
    setHasUnsavedChanges(false);
    showToast("Área de trabalho limpa.");
  };

  const cancelActiveWork = () => {
    translationRunRef.current += 1;
    chatRunRef.current += 1;
    translationInFlightRef.current = false;
    setIsTranslating(false);
    setIsChatLoading(false);
    setProgressMessage("");
    setTranslationProgress(0);
  };

  const handleClear = () => {
    if (hasUnsavedChanges) setIsConfirmationOpen(true);
    else confirmClear();
  };

  const handleDocumentProcessed = (text: string, metadata: DocumentMetadata) => {
    handleOriginalTextChange(text);
    if (!entryTitle.trim()) setEntryTitle(metadata.name.replace(/\.[^.]+$/, ""));
    showToast(`Documento “${metadata.name}” importado.`);
  };

  const handleCloseOnboarding = () => {
    setShowOnboarding(false);
    try {
      localStorage.setItem("hasSeenOnboarding", "true");
    } catch {
      // O onboarding fica fechado nesta sessão mesmo se o navegador bloquear armazenamento.
    }
  };

  const densityClasses = viewService.getDensityClasses(viewPrefs.density);

  return (
    <div className={cn("min-h-screen flex flex-col transition-colors duration-500", viewPrefs.density === "reading" ? "bg-white" : "bg-slate-50")}>
      <Header
        onClear={handleClear}
        onExport={() => handleOpenExport()}
        onOpenProjects={() => setIsProjectManagerOpen(true)}
        viewPrefs={viewPrefs}
        onUpdateViewPrefs={updateViewPrefs}
      />

      {showOnboarding && <Onboarding onClose={handleCloseOnboarding} />}

      <main className={cn(
        "flex-1 flex flex-col lg:flex-row w-full mx-auto relative transition-all duration-500 pb-20 lg:pb-0",
        viewPrefs.density === "reading" ? "max-w-4xl" : "max-w-[1600px]",
      )}>
        {viewPrefs.navigationMode === "panel" && (
          <button
            type="button"
            onClick={() => setIsSidebarOpen((open) => !open)}
            aria-label={isSidebarOpen ? "Fechar ajustes" : "Abrir ajustes"}
            aria-expanded={isSidebarOpen}
            className="lg:hidden fixed bottom-24 right-6 z-50 flex h-12 w-12 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg shadow-brand-200"
          >
            {isSidebarOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        )}

        <div className={cn(
          "fixed inset-0 z-40 lg:relative lg:z-0 lg:block transition-transform duration-300 ease-in-out",
          isSidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
          viewPrefs.navigationMode === "guided" ? "hidden lg:block" : "",
        )}>
          <button
            type="button"
            aria-label="Fechar ajustes"
            className="absolute inset-0 w-full bg-slate-900/20 backdrop-blur-sm lg:hidden"
            onClick={() => setIsSidebarOpen(false)}
          />
          <Sidebar
            settings={settings}
            onSettingsChange={handleSettingsChange}
            onResetSettings={handleResetSettings}
            recentEntries={recentEntries}
            onLoadEntry={handleLoadEntry}
            onOpenProjects={() => setIsProjectManagerOpen(true)}
            viewPrefs={viewPrefs}
            className={cn("relative w-72 h-full lg:sticky lg:top-20 lg:h-[calc(100vh-5rem)] shadow-2xl lg:shadow-none bg-white", densityClasses.card)}
          />
        </div>

        <div className={cn("flex-1 flex flex-col min-w-0 transition-all duration-500", densityClasses.container)}>
          <div className={cn("mx-auto w-full flex flex-col h-full transition-all duration-500", viewPrefs.density === "reading" ? "max-w-3xl" : "max-w-5xl")}>
            <div className={cn("flex-1 flex flex-col h-full", viewPrefs.navigationMode === "guided" ? "block" : "flex flex-col lg:flex-row gap-6 p-4 lg:p-6")}>
              <div className={cn("flex-1 flex flex-col", viewPrefs.navigationMode === "guided" && mobileActiveTab !== "translate" ? "hidden lg:flex" : "flex")}>
                <TranslationWorkspace
                  originalText={originalText}
                  translatedText={translatedText}
                  translationOutdated={translationOutdated}
                  detectedLanguage={detectedLanguage}
                  isTranslating={isTranslating}
                  progressMessage={progressMessage}
                  translationProgress={translationProgress}
                  translationBlocks={translationBlocks}
                  error={error}
                  onOriginalTextChange={handleOriginalTextChange}
                  onTranslatedTextChange={handleTranslatedTextChange}
                  onTranslate={handleTranslate}
                  onClear={handleClear}
                  onExampleClick={handleOriginalTextChange}
                  onDocumentProcessed={handleDocumentProcessed}
                  onSave={handleSaveClick}
                  entryTitle={entryTitle}
                  onEntryTitleChange={(title) => { setEntryTitle(title); setHasUnsavedChanges(true); }}
                  onOpenProjects={() => setIsProjectManagerOpen(true)}
                  onOpenExport={() => handleOpenExport()}
                  notes={notes}
                  adaptedExpressions={adaptedExpressions}
                  translationStrategy={translationStrategy}
                  toneDetected={toneDetected}
                  showNotes={settings.showNotes}
                  hasUnsavedChanges={hasUnsavedChanges}
                  viewPrefs={viewPrefs}
                />
              </div>

              {viewPrefs.navigationMode === "guided" && mobileActiveTab === "notes" && (
                <div className="flex-1 flex flex-col p-4">
                  <TranslatorNotes
                    notes={notes}
                    adaptedExpressions={adaptedExpressions}
                    translationStrategy={translationStrategy}
                    toneDetected={toneDetected}
                    isVisible={settings.showNotes && Boolean(translatedText)}
                    viewPrefs={viewPrefs}
                    defaultExpanded
                  />
                </div>
              )}

              <div className={cn("flex-1 flex flex-col", viewPrefs.navigationMode === "guided" && mobileActiveTab !== "chat" ? "hidden lg:flex" : "flex")}>
                <ChatTab
                  messages={chatMessages}
                  isTyping={isChatLoading}
                  onSendMessage={handleChatSubmit}
                  onSuggestionClick={handleChatSubmit}
                  hasTranslation={Boolean(translatedText) && !isTranslating}
                  viewPrefs={viewPrefs}
                />
              </div>
            </div>
          </div>
        </div>
      </main>

      {viewPrefs.navigationMode === "guided" && (
        <nav aria-label="Navegação móvel" className="lg:hidden fixed bottom-0 left-0 right-0 bg-white/80 backdrop-blur-lg border-t border-slate-100 px-6 py-3 flex items-center justify-between z-50 shadow-[0_-4px_20px_rgba(0,0,0,0.05)]">
          <MobileNavItem active={mobileActiveTab === "translate"} onClick={() => setMobileActiveTab("translate")} icon={<BookOpen className="h-5 w-5" />} label="Traduzir" />
          <MobileNavItem active={mobileActiveTab === "chat"} onClick={() => setMobileActiveTab("chat")} icon={<MessageCircle className="h-5 w-5" />} label="Apoio" />
          <MobileNavItem active={mobileActiveTab === "notes"} onClick={() => setMobileActiveTab("notes")} icon={<Settings className="h-5 w-5" />} label="Notas" />
          <MobileNavItem active={mobileActiveTab === "projects"} onClick={() => { setMobileActiveTab("projects"); setIsProjectManagerOpen(true); }} icon={<FolderOpen className="h-5 w-5" />} label="Projetos" />
        </nav>
      )}

      <ProjectManager
        isOpen={isProjectManagerOpen}
        onClose={() => { setIsProjectManagerOpen(false); refreshRecentEntries(); }}
        onLoadEntry={handleLoadEntry}
        onOpenExport={handleOpenExport}
        onCurrentEntryDeleted={() => {
          setCurrentEntryId(null);
          setHasUnsavedChanges(true);
          showToast("A entrada salva foi excluída; o conteúdo atual permanece como trabalho não salvo.", "info");
        }}
        currentEntryId={currentEntryId}
        viewPrefs={viewPrefs}
      />

      {isSaveModalOpen && (
        <SaveModal
          onSave={handleSaveToProject}
          onClose={() => setIsSaveModalOpen(false)}
          defaultTitle={entryTitle || deriveTitle(originalText)}
          viewPrefs={viewPrefs}
        />
      )}

      {isExportModalOpen && (
        <Suspense fallback={<div role="status" className="fixed inset-0 z-[100] grid place-items-center bg-slate-900/40 text-white">Carregando exportação...</div>}>
          <ExportModal
            entry={exportData.entry ?? null}
            project={exportData.project ?? null}
            allProjectEntries={exportData.allEntries}
            onClose={() => setIsExportModalOpen(false)}
            onSuccess={(message) => showToast(message)}
            onError={(message) => showToast(message, "error")}
            viewPrefs={viewPrefs}
          />
        </Suspense>
      )}

      <ConfirmationModal
        isOpen={isConfirmationOpen}
        title="Limpar área de trabalho?"
        message="Existem alterações não salvas. Deseja descartá-las e começar do zero?"
        confirmLabel="Sim, limpar"
        cancelLabel="Manter"
        variant="danger"
        onConfirm={confirmClear}
        onClose={() => setIsConfirmationOpen(false)}
        viewPrefs={viewPrefs}
      />

      <AnimatePresence>
        {toast && (
          <motion.div
            role={toast.type === "error" ? "alert" : "status"}
            aria-live={toast.type === "error" ? "assertive" : "polite"}
            initial={{opacity: 0, y: 50, scale: 0.9}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, y: 20, scale: 0.9}}
            className={cn(
              "fixed bottom-24 lg:bottom-8 left-1/2 -translate-x-1/2 z-[110] px-6 py-3 rounded-2xl shadow-2xl flex items-center gap-3 border backdrop-blur-md max-w-[90vw]",
              toast.type === "success" ? "bg-emerald-500/95 text-white border-emerald-400" : toast.type === "error" ? "bg-red-500/95 text-white border-red-400" : "bg-slate-800/95 text-white border-slate-700",
            )}
          >
            {toast.type === "success" && <CheckCircle2 className="h-5 w-5 shrink-0" />}
            {toast.type === "error" && <AlertCircle className="h-5 w-5 shrink-0" />}
            <span className="text-sm font-bold tracking-wide">{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <Footer />
    </div>
  );
}

function MobileNavItem({active, onClick, icon, label}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn("flex flex-col items-center gap-1 transition-all duration-300", active ? "text-brand-600 scale-110" : "text-slate-400 hover:text-slate-600")}
    >
      <span className={cn("p-2 rounded-xl transition-colors", active ? "bg-brand-50" : "bg-transparent")}>{icon}</span>
      <span className={cn("text-[10px] font-bold uppercase tracking-widest", active ? "opacity-100" : "opacity-60")}>{label}</span>
    </button>
  );
}

function countParagraphs(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\n\s*\n/).filter(Boolean).length : 0;
}

function deduplicateAdaptations(items: AdaptedExpression[]): AdaptedExpression[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.original}\u0000${item.adapted}\u0000${item.explanation}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function deriveTitle(text: string): string {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim())?.trim() ?? "";
  return firstLine ? `${firstLine.slice(0, 60)}${firstLine.length > 60 ? "…" : ""}` : "Nova tradução";
}

function safeListEntries(): TranslationEntry[] {
  try {
    return storageService.listAllEntries();
  } catch {
    return [];
  }
}

function safeStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function ensureCurrentRun(runId: number, reference: React.RefObject<number>): void {
  if (runId !== reference.current) throw new CancelledRunError();
}

class CancelledRunError extends Error {}
