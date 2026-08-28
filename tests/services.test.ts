import assert from "node:assert/strict";
import {beforeEach, describe, test} from "node:test";
import {
  buildTranslationPrompt,
  normalizeTranslationText,
  parseTranslationResponse,
} from "../src/services/geminiService";
import type {TranslationSettings} from "../src/services/geminiService";
import {
  getDocumentTranslationScopeText,
  splitLargeDocumentIntoChunks,
} from "../src/services/documentService";
import type {ProcessingResult} from "../src/services/documentService";
import {exportService} from "../src/services/exportService";
import {storageService} from "../src/services/storageService";

const SETTINGS: TranslationSettings = {
  sourceLanguage: "auto",
  targetLanguage: "pt-BR",
  mode: "Equilibrado",
  tone: "Neutro",
  culturalAdaptation: "Moderada",
  preserveNames: true,
  showNotes: true,
};

describe("respostas e prompts de tradução", () => {
  test("não aplica substituições lexicais destrutivas ao resultado", () => {
    const result = parseTranslationResponse(JSON.stringify({
      detected_source_language: "Português",
      translation: "A necropsia confirmou o laudo.\n\nUm boxeador disse: fico chocada.",
      translator_notes: [],
      adapted_expressions: [],
      tone_detected: "técnico",
      translation_strategy: "fiel",
    }), SETTINGS);

    assert.equal(
      result.translatedText,
      "A necropsia confirmou o laudo.\n\nUm boxeador disse: fico chocada.",
    );
  });

  test("orientações específicas de PT-BR não vazam para outros idiomas", () => {
    const prompt = buildTranslationPrompt("A quiet morning.", {...SETTINGS, targetLanguage: "en"});
    assert.match(prompt, /para English/);
    assert.doesNotMatch(prompt, /cadaver juice|narradora|suspense contemporâneo/i);
  });

  test("exige JSON válido e respeita a opção de ocultar notas", () => {
    assert.throws(() => parseTranslationResponse("texto solto", SETTINGS), /resposta inválida/i);
    const result = parseTranslationResponse(JSON.stringify({
      translation: "Texto traduzido.",
      translator_notes: ["Nota que deve ser ocultada"],
      adapted_expressions: [],
    }), {...SETTINGS, showNotes: false});
    assert.deepEqual(result.notes, []);
  });

  test("normaliza ruído sem alterar conteúdo ou parágrafos", () => {
    assert.equal(
      normalizeTranslationText("  Necropsia\u00a0\r\n\r\nUm boxeador.   \r\n"),
      "  Necropsia\n\nUm boxeador.",
    );
  });
});

describe("segmentação e escopo de documentos", () => {
  test("remonta exatamente o texto original após segmentar", () => {
    const source = `${"Primeiro parágrafo. ".repeat(12)}\n\n${"Segundo parágrafo! ".repeat(12)}\nLinha final.`;
    const chunks = splitLargeDocumentIntoChunks(source, 180);
    assert.ok(chunks.length > 1);
    assert.equal(chunks.map((chunk) => chunk.text + chunk.suffix).join(""), source);
    assert.equal(chunks.every((chunk) => chunk.text.length > 0), true);
    assert.deepEqual(chunks.map((chunk) => chunk.index), chunks.map((_, index) => index));
  });

  test("rejeita tamanho de bloco inválido", () => {
    assert.throws(() => splitLargeDocumentIntoChunks("texto", 0), /tamanho mínimo/i);
  });

  test("não aceita páginas e intervalos fora dos limites", () => {
    const result: ProcessingResult = {
      text: "um\n\ndois\n\ntrês",
      pages: [
        {pageNumber: 1, text: "um"},
        {pageNumber: 2, text: "dois"},
        {pageNumber: 3, text: "três"},
      ],
      metadata: {
        id: "doc",
        name: "teste.pdf",
        size: 100,
        type: "pdf",
        lastModified: 1,
        pageCount: 3,
        extractionStatus: "success",
      },
    };
    assert.equal(getDocumentTranslationScopeText(result, {mode: "page", pageNumber: 9}), "");
    assert.equal(getDocumentTranslationScopeText(result, {mode: "range", range: {start: 3, end: 2}}), "");
    assert.equal(getDocumentTranslationScopeText(result, {mode: "range", range: {start: 2, end: 3}}), "dois\n\ntrês");
  });
});

describe("armazenamento local", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: new MemoryStorage(),
    });
    storageService.consumeWarning();
  });

  test("duplica entradas com ID novo e recalcula contagem", () => {
    const project = storageService.createProject({name: "Livro"});
    const entry = storageService.createEntry(project.id, {title: "Capítulo 1", sourceText: "Hello"});
    const copy = storageService.duplicateEntry(entry.id);

    assert.notEqual(copy.id, entry.id);
    assert.equal(copy.title, "Capítulo 1 (Cópia)");
    assert.equal(storageService.listEntriesByProject(project.id).length, 2);
    assert.equal(storageService.getProject(project.id)?.entryCount, 2);
  });

  test("migra idiomas legados sem perder entradas", () => {
    localStorage.setItem("tlc_projects", JSON.stringify([{
      id: "p1",
      name: "Legado",
      createdAt: 1,
      updatedAt: 1,
      entryCount: 99,
    }]));
    localStorage.setItem("tlc_entries", JSON.stringify([{
      id: "e1",
      projectId: "p1",
      title: "Entrada",
      sourceLanguage: "English",
      targetLanguage: "Português (Brasil)",
      createdAt: 1,
      updatedAt: 1,
    }]));

    const entry = storageService.getEntry("e1");
    assert.equal(entry?.sourceLanguage, "en");
    assert.equal(entry?.targetLanguage, "pt-BR");
    assert.equal(storageService.getProject("p1")?.entryCount, 1);
  });

  test("preserva backup quando o estado atual está corrompido", () => {
    localStorage.setItem("tlc_storage_v2", "{não é json");
    assert.deepEqual(storageService.listProjects(), []);
    assert.equal(localStorage.getItem("tlc_storage_v2_corrupt_backup"), "{não é json");
    assert.match(storageService.consumeWarning() ?? "", /corrompidos/i);
  });
});

describe("exportação", () => {
  test("gera nomes de arquivo seguros com fallback", () => {
    assert.equal(exportService.sanitizeFilename("../../Meu Capítulo?.docx"), "meu-capitulodocx");
    assert.equal(exportService.sanitizeFilename("🔥🔥"), "traducao");
  });

  test("inclui chat quando solicitado", () => {
    const text = exportService.buildTextContent({
      title: "Teste",
      sourceText: "Original",
      translatedText: "Tradução",
      chatHistory: [{role: "user", text: "Por quê?"}, {role: "model", text: "Por contexto."}],
    }, {
      includeOriginal: false,
      includeTranslation: true,
      includeNotes: false,
      includeSettings: false,
      includeChat: true,
      includeMetadata: false,
      includePageSeparation: false,
      format: "txt",
    });
    assert.match(text, /HISTÓRICO DO CHAT/);
    assert.match(text, /Usuário: Por quê\?/);
  });
});

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, String(value));
  }
}
