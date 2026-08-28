import React, {useEffect, useId, useMemo, useState} from "react";
import {
  Clock,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Globe,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {format} from "date-fns";
import {ptBR} from "date-fns/locale";
import {motion} from "motion/react";
import {getLanguageLabel} from "../../services/geminiService";
import {storageService} from "../../services/storageService";
import type {Project, TranslationEntry} from "../../services/storageService";
import type {ViewPreferences} from "../../services/viewService";
import {cn} from "../../utils";

interface ProjectManagerProps {
  isOpen: boolean;
  onClose: () => void;
  onLoadEntry: (entry: TranslationEntry) => void;
  onOpenExport: (entry?: TranslationEntry, project?: Project, allEntries?: TranslationEntry[]) => void;
  onCurrentEntryDeleted: () => void;
  currentEntryId?: string | null;
  viewPrefs: ViewPreferences;
}

export const ProjectManager: React.FC<ProjectManagerProps> = ({
  isOpen,
  onClose,
  onLoadEntry,
  onOpenExport,
  onCurrentEntryDeleted,
  currentEntryId,
  viewPrefs,
}) => {
  const titleId = useId();
  const [projects, setProjects] = useState<Project[]>([]);
  const [entries, setEntries] = useState<TranslationEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const syncData = (preferredProjectId?: string | null) => {
    try {
      const nextProjects = storageService.listProjects();
      const candidateId = preferredProjectId ?? selectedProjectId;
      const nextSelectedId = nextProjects.some((project) => project.id === candidateId)
        ? candidateId
        : nextProjects[0]?.id ?? null;
      setProjects(nextProjects);
      setSelectedProjectId(nextSelectedId);
      setEntries(nextSelectedId ? storageService.listEntriesByProject(nextSelectedId) : []);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar os projetos.");
    }
  };

  useEffect(() => {
    if (isOpen) syncData();
    // A sincronização deve ocorrer ao abrir; mudanças internas chamam syncData explicitamente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isOpen, onClose]);

  const selectedProject = projects.find((project) => project.id === selectedProjectId);
  const filteredProjects = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase("pt-BR");
    return query
      ? projects.filter((project) => project.name.toLocaleLowerCase("pt-BR").includes(query))
      : projects;
  }, [projects, searchQuery]);

  if (!isOpen) return null;

  const selectProject = (id: string) => {
    setSelectedProjectId(id);
    setEntries(storageService.listEntriesByProject(id));
  };

  const createProject = () => {
    if (!newProjectName.trim()) return;
    try {
      const project = storageService.createProject({name: newProjectName});
      setNewProjectName("");
      setIsCreatingProject(false);
      syncData(project.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível criar o projeto.");
    }
  };

  const deleteProject = (id: string) => {
    const project = projects.find((candidate) => candidate.id === id);
    if (!project || !window.confirm(`Excluir “${project.name}” e todas as traduções desse projeto?`)) return;
    try {
      const removesCurrentEntry = currentEntryId
        ? storageService.getEntry(currentEntryId)?.projectId === id
        : false;
      storageService.deleteProject(id);
      if (removesCurrentEntry) onCurrentEntryDeleted();
      syncData(selectedProjectId === id ? null : selectedProjectId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível excluir o projeto.");
    }
  };

  const deleteEntry = (entry: TranslationEntry) => {
    if (!window.confirm(`Excluir a tradução “${entry.title}”?`)) return;
    try {
      storageService.deleteEntry(entry.id);
      if (entry.id === currentEntryId) onCurrentEntryDeleted();
      syncData(entry.projectId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível excluir a tradução.");
    }
  };

  const duplicateEntry = (entry: TranslationEntry) => {
    try {
      storageService.duplicateEntry(entry.id);
      syncData(entry.projectId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível duplicar a tradução.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        initial={{opacity: 0, scale: 0.95, y: 20}}
        animate={{opacity: 1, scale: 1, y: 0}}
        className="bg-white w-full max-w-5xl h-[80vh] rounded-3xl shadow-2xl flex overflow-hidden border border-slate-200"
      >
        <aside className="w-72 bg-slate-50 border-r border-slate-100 flex flex-col">
          <div className="p-6 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FolderOpen className="h-5 w-5 text-brand-600" aria-hidden="true" />
              <h2 id={titleId} className="font-bold text-slate-800">Projetos</h2>
            </div>
            <button
              type="button"
              onClick={() => setIsCreatingProject(true)}
              aria-label="Criar projeto"
              className="p-1.5 bg-brand-600 text-white rounded-lg hover:bg-brand-700 transition-colors"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          <div className="p-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" aria-hidden="true" />
              <input
                type="search"
                aria-label="Buscar projeto"
                placeholder="Buscar projeto..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 outline-none transition-all"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {isCreatingProject && (
              <div className="p-2 space-y-2">
                <input
                  autoFocus
                  type="text"
                  maxLength={120}
                  aria-label="Nome do novo projeto"
                  placeholder="Nome do projeto"
                  value={newProjectName}
                  onChange={(event) => setNewProjectName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") createProject();
                    if (event.key === "Escape") setIsCreatingProject(false);
                  }}
                  className="w-full px-3 py-2 border border-brand-300 rounded-lg text-sm outline-none ring-2 ring-brand-500/10"
                />
                <div className="flex gap-2">
                  <button type="button" onClick={createProject} className="flex-1 py-1.5 bg-brand-600 text-white text-xs font-bold rounded-lg">Criar</button>
                  <button type="button" onClick={() => setIsCreatingProject(false)} className="flex-1 py-1.5 bg-slate-200 text-slate-600 text-xs font-bold rounded-lg">Cancelar</button>
                </div>
              </div>
            )}

            {filteredProjects.map((project) => (
              <div
                key={project.id}
                className={cn(
                  "flex items-center rounded-xl transition-all group",
                  selectedProjectId === project.id ? "bg-brand-50 text-brand-700 shadow-sm" : "text-slate-600 hover:bg-slate-100",
                )}
              >
                <button type="button" onClick={() => selectProject(project.id)} className="min-w-0 flex-1 flex flex-col items-start p-3">
                  <span className="font-semibold text-sm truncate w-full text-left">{project.name}</span>
                  <span className="text-[10px] opacity-60">{project.entryCount} {project.entryCount === 1 ? "tradução" : "traduções"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => deleteProject(project.id)}
                  aria-label={`Excluir projeto ${project.name}`}
                  className="p-2 mr-1 text-slate-400 hover:text-red-500 opacity-60 group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {!filteredProjects.length && !isCreatingProject && (
              <p className="p-4 text-center text-xs text-slate-400">Nenhum projeto encontrado.</p>
            )}
          </div>
        </aside>

        <section className="flex-1 flex flex-col bg-white min-w-0">
          <div className="p-6 border-b border-slate-100 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-slate-800 truncate">{selectedProject?.name ?? "Selecione um projeto"}</h3>
              <p className="text-xs text-slate-500">Gerencie as traduções deste projeto</p>
            </div>
            <div className="flex items-center gap-2">
              {selectedProject && entries.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenExport(entries[0], selectedProject, entries)}
                  className="flex items-center gap-2 px-3 py-2 text-xs font-bold text-brand-700 bg-brand-50 hover:bg-brand-100 rounded-xl"
                >
                  <Download className="h-4 w-4" />
                  Exportar projeto
                </button>
              )}
              <button type="button" onClick={onClose} aria-label="Fechar projetos" className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-all">
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {error && <p role="alert" className="mx-6 mt-4 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-700">{error}</p>}

          <div className={cn("flex-1 overflow-y-auto", viewPrefs.density === "compact" ? "p-4" : "p-6")}>
            {!selectedProjectId ? (
              <EmptyState icon={FolderOpen} message="Crie ou selecione um projeto para ver as traduções." />
            ) : entries.length === 0 ? (
              <EmptyState icon={FileText} message="Nenhuma tradução neste projeto ainda." />
            ) : (
              <div className="grid grid-cols-1 gap-4">
                {entries.map((entry) => (
                  <article
                    key={entry.id}
                    className={cn(
                      "group relative p-5 rounded-2xl border transition-all hover:shadow-md",
                      currentEntryId === entry.id ? "border-brand-200 bg-brand-50/30 ring-1 ring-brand-100" : "border-slate-100 hover:border-brand-100 bg-white",
                    )}
                  >
                    <div className="flex items-start justify-between gap-4 mb-3">
                      <div className="flex flex-col gap-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="font-bold text-slate-800 truncate">{entry.title}</h4>
                          <span className={cn(
                            "px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider",
                            entry.status === "Final" ? "bg-emerald-100 text-emerald-700" : entry.status === "Revisado" ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-600",
                          )}>{entry.status}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
                          <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{format(entry.updatedAt, "d 'de' MMM, HH:mm", {locale: ptBR})}</span>
                          <span className="flex items-center gap-1"><Globe className="h-3 w-3" />{getLanguageLabel(entry.sourceLanguage)} → {getLanguageLabel(entry.targetLanguage)}</span>
                          {entry.manuallyEdited && <span>Editada manualmente</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button type="button" onClick={() => onLoadEntry(entry)} className="px-4 py-2 bg-brand-600 text-white text-xs font-bold rounded-xl hover:bg-brand-700 transition-all shadow-sm">Abrir</button>
                        <button type="button" onClick={() => onOpenExport(entry, selectedProject)} aria-label={`Exportar ${entry.title}`} className="p-2 text-slate-400 hover:text-brand-600 hover:bg-brand-50 rounded-xl"><Download className="h-4 w-4" /></button>
                        <button type="button" onClick={() => duplicateEntry(entry)} aria-label={`Duplicar ${entry.title}`} className="p-2 text-slate-400 hover:text-brand-600 hover:bg-brand-50 rounded-xl"><Copy className="h-4 w-4" /></button>
                        <button type="button" onClick={() => deleteEntry(entry)} aria-label={`Excluir ${entry.title}`} className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-xl"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Preview label="Original" text={entry.sourceText} />
                      <Preview label="Tradução" text={entry.translatedText} translated />
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>
      </motion.div>
    </div>
  );
};

function EmptyState({icon: Icon, message}: {icon: typeof FolderOpen; message: string}) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-4 text-center">
      <Icon className="h-12 w-12 opacity-20" />
      <p>{message}</p>
    </div>
  );
}

function Preview({label, text, translated = false}: {label: string; text: string; translated?: boolean}) {
  return (
    <div className={cn("p-3 rounded-xl border", translated ? "bg-brand-50/20 border-brand-50/50" : "bg-slate-50/50 border-slate-100")}>
      <p className={cn("text-[10px] font-bold uppercase tracking-widest mb-1", translated ? "text-brand-400" : "text-slate-400")}>{label}</p>
      <p className={cn("text-xs line-clamp-2 font-serif", translated ? "text-slate-700" : "text-slate-600 italic")}>{text.slice(0, 150) || "(vazio)"}</p>
    </div>
  );
}
