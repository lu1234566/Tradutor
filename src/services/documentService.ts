import {performOcrOnImage} from "./geminiService";

export type DocumentType = "pdf" | "txt" | "docx" | "md" | "epub" | "unknown";
export type ExtractionStatus = "idle" | "extracting" | "success" | "error";

export interface PageContent {
  pageNumber: number;
  text: string;
}

export interface DocumentMetadata {
  id: string;
  name: string;
  size: number;
  type: DocumentType;
  lastModified: number;
  pageCount?: number;
  extractedAt?: number;
  extractionStatus: ExtractionStatus;
}

export interface ProcessingResult {
  text: string;
  metadata: DocumentMetadata;
  pages: PageContent[];
}

export type TranslationScopeMode = "full" | "page" | "range" | "selection";

export interface TranslationScope {
  mode: TranslationScopeMode;
  pageNumber?: number;
  range?: {start: number; end: number};
  selection?: string;
}

export interface DocumentChunk {
  id: string;
  text: string;
  suffix: string;
  originalLength: number;
  paragraphCount: number;
  index: number;
  total: number;
  status: "pending" | "translating" | "success" | "retrying" | "failed";
  attempts: number;
  error?: string;
  translatedText?: string;
}

interface PdfTextItem {
  str: string;
  hasEOL?: boolean;
}

interface PdfPageLike {
  getViewport(options: {scale: number}): {width: number; height: number};
  getTextContent(): Promise<{items: unknown[]}>;
  render(options: {canvasContext: CanvasRenderingContext2D; viewport: unknown; canvas: HTMLCanvasElement}): {promise: Promise<unknown>};
  cleanup(): void;
}

export const MAX_FILE_SIZE = 20 * 1024 * 1024;
export const MAX_PAGES = 150;
export const MAX_TEXT_LENGTH = 500_000;
const MAX_OCR_PAGES = 10;
const MAX_CANVAS_PIXELS = 4_000_000;
const MAX_OCR_BASE64_LENGTH = 3_500_000;

export function validatePdfLimits(metadata: DocumentMetadata): {valid: boolean; error?: string} {
  if (metadata.size > MAX_FILE_SIZE) {
    return {
      valid: false,
      error: `O arquivo excede o limite de ${formatFileSize(MAX_FILE_SIZE)}. Tente um arquivo menor ou divida o PDF.`,
    };
  }
  if (metadata.pageCount !== undefined && metadata.pageCount > MAX_PAGES) {
    return {
      valid: false,
      error: `O documento possui ${metadata.pageCount} páginas, acima do limite de ${MAX_PAGES}. Divida o PDF antes de importar.`,
    };
  }
  return {valid: true};
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 Bytes";
  const units = ["Bytes", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const unit = units[index] ?? "Bytes";
  return `${Number.parseFloat((bytes / (1024 ** index)).toFixed(2))} ${unit}`;
}

export function normalizeExtractedText(text: string): string {
  if (!text) return "";
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

export function validateUploadedFile(file: File): {valid: boolean; error?: string} {
  if (!file) return {valid: false, error: "Nenhum arquivo selecionado."};
  if (file.size === 0) return {valid: false, error: "O arquivo parece estar vazio."};
  if (file.size > MAX_FILE_SIZE) {
    return {valid: false, error: `Arquivo muito grande. O limite atual é de ${formatFileSize(MAX_FILE_SIZE)}.`};
  }

  const type = getDocumentType(file.name);
  if (type === "epub") {
    return {valid: false, error: "O formato .epub ainda não é suportado. Converta para DOCX, PDF, TXT ou Markdown."};
  }
  if (type === "unknown") {
    return {valid: false, error: "Formato não suportado. Use PDF, DOCX, TXT ou Markdown."};
  }
  return {valid: true};
}

export function showDocumentWorkflowMessage(
  type: "no-text" | "limit-exceeded" | "partial-failure" | "download-error",
  context?: {index: number},
): string {
  switch (type) {
    case "no-text":
      return "O PDF não contém texto selecionável suficiente. O OCR automático é limitado às primeiras páginas sem texto.";
    case "limit-exceeded":
      return "O documento excede o limite de processamento. Divida-o em arquivos menores.";
    case "partial-failure":
      return `Houve um problema ao traduzir o bloco ${(context?.index ?? 0) + 1}. Você pode tentar novamente ou preservar os blocos já concluídos.`;
    case "download-error":
      return "Não foi possível gerar o arquivo. Você ainda pode copiar a tradução para a área de transferência.";
  }
}

export function buildDocumentProgressState(current: number, total: number, step: string) {
  const safeTotal = Math.max(0, Math.trunc(total));
  const safeCurrent = Math.min(safeTotal, Math.max(0, Math.trunc(current)));
  const percentage = safeTotal > 0 ? Math.round((safeCurrent / safeTotal) * 100) : 0;
  return {
    percentage,
    message: `${step} (${safeCurrent} de ${safeTotal})`,
    isComplete: safeTotal > 0 && safeCurrent === safeTotal,
  };
}

export function handleDocumentTranslationFailure(
  error: unknown,
  context: {index: number; total: number},
) {
  console.error(`Falha no bloco ${context.index + 1}/${context.total}:`, error);
  return {
    error: true,
    message: showDocumentWorkflowMessage("partial-failure", context),
    retryable: true,
  };
}

export function getDocumentType(fileName: string): DocumentType {
  const extension = fileName.split(".").pop()?.toLowerCase();
  switch (extension) {
    case "pdf": return "pdf";
    case "txt": return "txt";
    case "docx": return "docx";
    case "md": return "md";
    case "epub": return "epub";
    default: return "unknown";
  }
}

export async function extractTextFromPDF(
  file: File,
  onProgress?: (message: string) => void,
): Promise<{pages: PageContent[]; fullText: string; pageCount: number}> {
  assertValidFile(file);
  onProgress?.("Carregando o leitor de PDF...");

  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).href;

  const loadingTask = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    maxImageSize: MAX_CANVAS_PIXELS,
  });
  loadingTask.onProgress = ({loaded, total}: {loaded: number; total: number}) => {
    if (total > 0) onProgress?.(`Carregando arquivo: ${Math.round((loaded / total) * 100)}%`);
  };

  try {
    const pdf = await loadingTask.promise;
    if (pdf.numPages > MAX_PAGES) {
      await loadingTask.destroy();
      throw new DocumentProcessingError(`O PDF possui ${pdf.numPages} páginas, acima do limite de ${MAX_PAGES}.`);
    }

    const pages: PageContent[] = [];
    let textLength = 0;
    onProgress?.(`Documento carregado. Analisando ${pdf.numPages} páginas...`);

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      onProgress?.(`Processando página ${pageNumber} de ${pdf.numPages}...`);
      const page = await pdf.getPage(pageNumber) as unknown as PdfPageLike;
      const textContent = await page.getTextContent();
      let pageText = normalizeExtractedText(extractPdfTextItems(textContent.items));

      if (!pageText && pageNumber <= MAX_OCR_PAGES) {
        onProgress?.(`Página ${pageNumber} sem texto selecionável. Executando OCR...`);
        try {
          const image = await renderPageToImage(page);
          pageText = normalizeExtractedText(await performOcrOnImage(image, "image/jpeg"));
        } catch (error) {
          console.warn(`OCR indisponível na página ${pageNumber}:`, error instanceof Error ? error.message : error);
          pageText = "[Não foi possível extrair o texto desta página]";
        }
      } else if (!pageText) {
        pageText = "[Página sem texto selecionável]";
      }

      textLength += pageText.length + 2;
      if (textLength > MAX_TEXT_LENGTH) {
        page.cleanup();
        await loadingTask.destroy();
        throw new DocumentProcessingError(
          `O texto extraído excede ${MAX_TEXT_LENGTH.toLocaleString("pt-BR")} caracteres. Divida o documento antes de importar.`,
        );
      }

      pages.push({pageNumber, text: pageText});
      page.cleanup();
    }

    await loadingTask.destroy();
    const hasRealContent = pages.some((page) =>
      page.text.length > 10 && !page.text.startsWith("[Página") && !page.text.startsWith("[Não foi"),
    );
    if (!hasRealContent) {
      throw new DocumentProcessingError(
        "O PDF não contém texto extraível e o OCR não identificou conteúdo suficiente. Verifique se o arquivo está protegido ou escaneado com baixa qualidade.",
      );
    }

    onProgress?.("Extração concluída.");
    return {pages, fullText: pages.map((page) => page.text).join("\n\n"), pageCount: pages.length};
  } catch (error) {
    try {
      await loadingTask.destroy();
    } catch {
      // O leitor pode já ter sido encerrado nos caminhos de limite excedido.
    }
    if (error instanceof DocumentProcessingError) throw error;
    const candidate = error as {name?: string};
    if (candidate?.name === "PasswordException") {
      throw new DocumentProcessingError("Este PDF está protegido por senha e não pode ser lido.");
    }
    console.error("Falha ao extrair PDF:", error);
    throw new DocumentProcessingError("Não foi possível ler o PDF. Ele pode estar corrompido ou ser incompatível.");
  }
}

export async function processUploadedDocument(
  file: File,
  onProgress?: (message: string) => void,
): Promise<ProcessingResult> {
  assertValidFile(file);
  const type = getDocumentType(file.name);
  let pages: PageContent[];
  let text: string;

  if (type === "pdf") {
    const result = await extractTextFromPDF(file, onProgress);
    pages = result.pages;
    text = result.fullText;
  } else if (type === "txt" || type === "md") {
    onProgress?.("Lendo arquivo de texto...");
    text = normalizeExtractedText(await file.text());
    pages = [{pageNumber: 1, text}];
  } else if (type === "docx") {
    onProgress?.("Extraindo texto do documento Word...");
    const mammoth = await import("mammoth");
    try {
      const result = await mammoth.extractRawText({arrayBuffer: await file.arrayBuffer()});
      text = normalizeExtractedText(result.value);
      pages = [{pageNumber: 1, text}];
    } catch (error) {
      console.error("Falha ao extrair DOCX:", error);
      throw new DocumentProcessingError("Não foi possível ler o DOCX. Verifique se o arquivo não está corrompido.");
    }
  } else {
    throw new DocumentProcessingError("Formato não suportado para extração de texto.");
  }

  if (!text) throw new DocumentProcessingError("O documento não contém texto extraível.");
  if (text.length > MAX_TEXT_LENGTH) {
    throw new DocumentProcessingError(
      `O texto excede ${MAX_TEXT_LENGTH.toLocaleString("pt-BR")} caracteres. Divida o documento antes de importar.`,
    );
  }

  return {
    text,
    pages,
    metadata: {
      id: createId(),
      name: file.name,
      size: file.size,
      type,
      lastModified: file.lastModified,
      pageCount: pages.length,
      extractedAt: Date.now(),
      extractionStatus: "success",
    },
  };
}

export function getDocumentTranslationScopeText(result: ProcessingResult, scope: TranslationScope): string {
  switch (scope.mode) {
    case "full":
      return result.text;
    case "page": {
      const pageNumber = toValidPage(scope.pageNumber, result.pages.length);
      return pageNumber ? result.pages.find((page) => page.pageNumber === pageNumber)?.text ?? "" : "";
    }
    case "range": {
      if (!scope.range) return "";
      const start = toValidPage(scope.range.start, result.pages.length);
      const end = toValidPage(scope.range.end, result.pages.length);
      if (!start || !end || start > end) return "";
      return result.pages
        .filter((page) => page.pageNumber >= start && page.pageNumber <= end)
        .map((page) => page.text)
        .join("\n\n");
    }
    case "selection":
      return scope.selection?.trim() ?? "";
  }
}

export function splitLargeDocumentIntoChunks(text: string, chunkSize = 5_000): DocumentChunk[] {
  if (!text) return [];
  if (!Number.isInteger(chunkSize) || chunkSize < 100) {
    throw new Error("O tamanho mínimo de bloco é 100 caracteres.");
  }

  const chunks: DocumentChunk[] = [];
  let offset = 0;

  while (offset < text.length) {
    const remaining = text.slice(offset);
    if (remaining.length <= chunkSize) {
      chunks.push(createChunk(remaining, "", chunks.length));
      break;
    }

    let splitIndex = findSplitIndex(remaining, chunkSize);
    if (splitIndex <= 0) splitIndex = chunkSize;
    const separatorMatch = remaining.slice(splitIndex).match(/^\s+/);
    const suffix = separatorMatch?.[0] ?? "";
    chunks.push(createChunk(remaining.slice(0, splitIndex), suffix, chunks.length));
    offset += splitIndex + suffix.length;
  }

  return chunks.map((chunk) => ({...chunk, total: chunks.length}));
}

function assertValidFile(file: File): void {
  const validation = validateUploadedFile(file);
  if (!validation.valid) throw new DocumentProcessingError(validation.error ?? "Arquivo inválido.");
}

function extractPdfTextItems(items: unknown[]): string {
  let text = "";
  for (const item of items) {
    if (!isPdfTextItem(item) || !item.str) continue;
    text += item.str;
    text += item.hasEOL ? "\n" : " ";
  }
  return text;
}

function isPdfTextItem(value: unknown): value is PdfTextItem {
  return value !== null && typeof value === "object" && "str" in value && typeof (value as PdfTextItem).str === "string";
}

async function renderPageToImage(page: PdfPageLike): Promise<string> {
  const baseViewport = page.getViewport({scale: 1});
  const idealScale = 1.75;
  const maxScale = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, baseViewport.width * baseViewport.height));
  const viewport = page.getViewport({scale: Math.min(idealScale, maxScale)});
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new DocumentProcessingError("O navegador não conseguiu preparar a página para OCR.");

  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  try {
    await page.render({canvasContext: context, viewport, canvas}).promise;
    for (const quality of [0.78, 0.64, 0.5, 0.4]) {
      const encoded = canvas.toDataURL("image/jpeg", quality).split(",")[1];
      if (encoded && encoded.length <= MAX_OCR_BASE64_LENGTH) return encoded;
    }
    throw new DocumentProcessingError(
      "A imagem desta página ficou grande demais para o OCR. Reduza a resolução do PDF ou processe a página separadamente.",
    );
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
}

function findSplitIndex(text: string, chunkSize: number): number {
  const minimum = Math.floor(chunkSize * 0.4);
  const candidates = [
    text.lastIndexOf("\n\n", chunkSize),
    text.lastIndexOf("\n", chunkSize),
    Math.max(text.lastIndexOf(". ", chunkSize), text.lastIndexOf("! ", chunkSize), text.lastIndexOf("? ", chunkSize)),
    text.lastIndexOf(" ", chunkSize),
  ];
  const candidate = candidates.find((index) => index >= minimum) ?? chunkSize;
  return text.slice(candidate, candidate + 2).match(/^[.!?] /) ? candidate + 1 : candidate;
}

function createChunk(text: string, suffix: string, index: number): DocumentChunk {
  return {
    id: createId(),
    text,
    suffix,
    originalLength: text.length,
    paragraphCount: text ? (text.match(/\n/g)?.length ?? 0) + 1 : 0,
    index,
    total: 0,
    status: "pending",
    attempts: 0,
  };
}

function toValidPage(value: number | undefined, pageCount: number): number | undefined {
  return value !== undefined && Number.isInteger(value) && value >= 1 && value <= pageCount ? value : undefined;
}

function createId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `doc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

class DocumentProcessingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentProcessingError";
  }
}
