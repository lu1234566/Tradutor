import type {ChatMessage, TranslationSettings} from "./geminiService";
import type {Project, TranslationEntry} from "./storageService";

export interface ExportOptions {
  includeOriginal: boolean;
  includeTranslation: boolean;
  includeNotes: boolean;
  includeSettings: boolean;
  includeChat: boolean;
  includeMetadata: boolean;
  includePageSeparation: boolean;
  format: "txt" | "docx" | "pdf" | "clipboard" | "comparison";
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  includeOriginal: true,
  includeTranslation: true,
  includeNotes: true,
  includeSettings: true,
  includeChat: false,
  includeMetadata: true,
  includePageSeparation: true,
  format: "txt",
};

export interface ExportData {
  title: string;
  sourceText: string;
  translatedText: string;
  notes?: string[];
  settings?: TranslationSettings;
  metadata?: {
    originalFilename?: string;
    pageRange?: string;
    sourceLanguage?: string;
    targetLanguage?: string;
    date?: string;
  };
  chatHistory?: ChatMessage[];
}

class ExportService {
  sanitizeFilename(name: string): string {
    const sanitized = name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9\s_-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 120);
    return sanitized || "traducao";
  }

  buildTextContent(data: ExportData, options: ExportOptions): string {
    const lines: string[] = [
      "=".repeat(60),
      "TRADUTOR LITERÁRIO CONTEXTUAL — EXPORTAÇÃO",
      `Título: ${data.title || "Tradução sem título"}`,
    ];

    if (options.includeMetadata && data.metadata) {
      if (data.metadata.originalFilename) lines.push(`Documento original: ${data.metadata.originalFilename}`);
      if (data.metadata.pageRange) lines.push(`Páginas: ${data.metadata.pageRange}`);
      if (data.metadata.date) lines.push(`Data: ${data.metadata.date}`);
      if (data.metadata.sourceLanguage) lines.push(`Idioma de origem: ${data.metadata.sourceLanguage}`);
      if (data.metadata.targetLanguage) lines.push(`Idioma de destino: ${data.metadata.targetLanguage}`);
    }
    lines.push("=".repeat(60), "");

    if (options.includeSettings && data.settings) {
      lines.push(
        "CONFIGURAÇÕES",
        `- Modo: ${data.settings.mode}`,
        `- Tom: ${data.settings.tone}`,
        `- Adaptação cultural: ${data.settings.culturalAdaptation}`,
        `- Preservar nomes: ${data.settings.preserveNames ? "Sim" : "Não"}`,
        "",
      );
    }

    if (options.format === "comparison") {
      lines.push("COMPARAÇÃO BILÍNGUE", "", "--- ORIGINAL ---", data.sourceText, "", "--- TRADUÇÃO ---", data.translatedText, "");
    } else {
      if (options.includeOriginal) lines.push("TEXTO ORIGINAL", "-".repeat(20), data.sourceText, "");
      if (options.includeTranslation) lines.push("TEXTO TRADUZIDO", "-".repeat(20), data.translatedText, "");
    }

    if (options.includeNotes && data.notes?.length) {
      lines.push("NOTAS DO TRADUTOR", "-".repeat(20));
      data.notes.forEach((note, index) => lines.push(`${index + 1}. ${note}`));
      lines.push("");
    }

    if (options.includeChat && data.chatHistory?.length) {
      lines.push("HISTÓRICO DO CHAT", "-".repeat(20));
      data.chatHistory.forEach((message) => {
        lines.push(`${message.role === "user" ? "Usuário" : "Assistente"}: ${message.text}`, "");
      });
    }

    return lines.join("\n").trimEnd();
  }

  async generateDocx(data: ExportData, options: ExportOptions): Promise<Blob> {
    const {
      AlignmentType,
      Document,
      HeadingLevel,
      Packer,
      Paragraph,
      Table,
      TableCell,
      TableRow,
      TextRun,
      WidthType,
    } = await import("docx");
    const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];
    const heading = (text: string) => new Paragraph({text, heading: HeadingLevel.HEADING_3});
    const paragraphs = (text: string) => text.split("\n").map((line) => new Paragraph({text: line || " "}));

    children.push(
      new Paragraph({text: "Tradutor Literário Contextual", heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER}),
      new Paragraph({text: data.title || "Tradução sem título", heading: HeadingLevel.HEADING_2, alignment: AlignmentType.CENTER}),
    );

    if (options.includeMetadata && data.metadata) {
      children.push(new Paragraph({text: " "}), heading("Metadados"));
      if (data.metadata.originalFilename) children.push(new Paragraph({text: `Documento original: ${data.metadata.originalFilename}`}));
      if (data.metadata.pageRange) children.push(new Paragraph({text: `Páginas: ${data.metadata.pageRange}`}));
      if (data.metadata.date) children.push(new Paragraph({text: `Data: ${data.metadata.date}`}));
      if (data.metadata.sourceLanguage) children.push(new Paragraph({text: `Origem: ${data.metadata.sourceLanguage}`}));
      if (data.metadata.targetLanguage) children.push(new Paragraph({text: `Destino: ${data.metadata.targetLanguage}`}));
    }

    if (options.includeSettings && data.settings) {
      children.push(
        new Paragraph({text: " "}),
        heading("Configurações"),
        new Paragraph({text: `Modo: ${data.settings.mode} | Tom: ${data.settings.tone} | Adaptação: ${data.settings.culturalAdaptation}`}),
      );
    }

    if (options.format === "comparison") {
      const originalParagraphs = splitParagraphs(data.sourceText);
      const translatedParagraphs = splitParagraphs(data.translatedText);
      const rowCount = Math.max(originalParagraphs.length, translatedParagraphs.length);
      const rows = Array.from({length: rowCount}, (_, index) => new TableRow({
        children: [
          new TableCell({children: paragraphs(originalParagraphs[index] ?? "")}),
          new TableCell({children: paragraphs(translatedParagraphs[index] ?? "")}),
        ],
      }));
      children.push(
        new Paragraph({text: " "}),
        heading("Comparação bilíngue"),
        new Table({
          width: {size: 100, type: WidthType.PERCENTAGE},
          rows: [
            new TableRow({
              tableHeader: true,
              children: [
                new TableCell({children: [new Paragraph({children: [new TextRun({text: "Original", bold: true})]})]}),
                new TableCell({children: [new Paragraph({children: [new TextRun({text: "Tradução", bold: true})]})]}),
              ],
            }),
            ...rows,
          ],
        }),
      );
    } else {
      if (options.includeOriginal) children.push(new Paragraph({text: " "}), heading("Texto original"), ...paragraphs(data.sourceText));
      if (options.includeTranslation) children.push(new Paragraph({text: " "}), heading("Texto traduzido"), ...paragraphs(data.translatedText));
    }

    if (options.includeNotes && data.notes?.length) {
      children.push(new Paragraph({text: " "}), heading("Notas do tradutor"));
      data.notes.forEach((note, index) => children.push(new Paragraph({text: `${index + 1}. ${note}`})));
    }

    if (options.includeChat && data.chatHistory?.length) {
      children.push(new Paragraph({text: " "}), heading("Histórico do chat"));
      data.chatHistory.forEach((message) => {
        children.push(new Paragraph({
          children: [
            new TextRun({text: `${message.role === "user" ? "Usuário" : "Assistente"}: `, bold: true}),
            new TextRun({text: message.text}),
          ],
        }));
      });
    }

    const document = new Document({sections: [{properties: {}, children}]});
    return Packer.toBlob(document);
  }

  async generatePdf(data: ExportData, options: ExportOptions): Promise<Blob> {
    const {jsPDF} = await import("jspdf");
    const pdf = new jsPDF({unit: "mm", format: "a4"});
    const margin = 18;
    const bottom = 279;
    const pageWidth = pdf.internal.pageSize.getWidth();
    let y = 18;

    const ensureSpace = (height: number) => {
      if (y + height > bottom) {
        pdf.addPage();
        y = 18;
      }
    };
    const addText = (text: string, size = 10, bold = false, color: [number, number, number] = [15, 23, 42]) => {
      pdf.setFont("helvetica", bold ? "bold" : "normal");
      pdf.setFontSize(size);
      pdf.setTextColor(...color);
      const lineHeight = Math.max(4.5, size * 0.42);
      for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
        const lines = paragraph ? pdf.splitTextToSize(paragraph, pageWidth - margin * 2) as string[] : [""];
        for (const line of lines) {
          ensureSpace(lineHeight);
          if (line) pdf.text(line, margin, y);
          y += lineHeight;
        }
      }
      y += 2.5;
    };

    addText("Tradutor Literário Contextual", 17, true);
    addText(data.title || "Tradução sem título", 13, true, [71, 85, 105]);

    if (options.includeMetadata && data.metadata) {
      addText("Metadados", 12, true);
      const metadata = [
        data.metadata.originalFilename && `Documento original: ${data.metadata.originalFilename}`,
        data.metadata.pageRange && `Páginas: ${data.metadata.pageRange}`,
        data.metadata.date && `Data: ${data.metadata.date}`,
        data.metadata.sourceLanguage && `Origem: ${data.metadata.sourceLanguage}`,
        data.metadata.targetLanguage && `Destino: ${data.metadata.targetLanguage}`,
      ].filter((item): item is string => Boolean(item));
      addText(metadata.join("\n"));
    }

    if (options.includeSettings && data.settings) {
      addText("Configurações", 12, true);
      addText(`Modo: ${data.settings.mode} | Tom: ${data.settings.tone} | Adaptação: ${data.settings.culturalAdaptation}`);
    }

    if (options.format === "comparison") {
      addText("Comparação bilíngue", 12, true);
      addPdfComparison(pdf, data.sourceText, data.translatedText, {margin, bottom, pageWidth, getY: () => y, setY: (value) => { y = value; }});
    } else {
      if (options.includeOriginal) {
        addText("Texto original", 12, true);
        addText(data.sourceText);
      }
      if (options.includeTranslation) {
        addText("Texto traduzido", 12, true);
        addText(data.translatedText);
      }
    }

    if (options.includeNotes && data.notes?.length) {
      addText("Notas do tradutor", 12, true);
      data.notes.forEach((note, index) => addText(`${index + 1}. ${note}`));
    }

    if (options.includeChat && data.chatHistory?.length) {
      addText("Histórico do chat", 12, true);
      data.chatHistory.forEach((message) => addText(`${message.role === "user" ? "Usuário" : "Assistente"}: ${message.text}`));
    }

    return pdf.output("blob");
  }

  downloadBlob(filename: string, blob: Blob): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  async export(data: ExportData, options: ExportOptions): Promise<boolean> {
    validateExport(data, options);
    let filename = this.sanitizeFilename(data.title);
    if (data.metadata?.pageRange) {
      filename += `-paginas-${this.sanitizeFilename(data.metadata.pageRange)}`;
    }

    if (options.format === "clipboard") {
      await copyText(this.buildTextContent(data, options));
      return true;
    }
    if (options.format === "docx") {
      this.downloadBlob(`${filename}.docx`, await this.generateDocx(data, options));
      return true;
    }
    if (options.format === "pdf") {
      this.downloadBlob(`${filename}.pdf`, await this.generatePdf(data, options));
      return true;
    }
    if (options.format === "comparison") {
      this.downloadBlob(`${filename}-comparacao.pdf`, await this.generatePdf(data, options));
      return true;
    }

    const text = this.buildTextContent(data, options);
    this.downloadBlob(`${filename}.txt`, new Blob([text], {type: "text/plain;charset=utf-8"}));
    return true;
  }

  handleDownloadFailure(error: unknown): string {
    console.error("Falha na exportação:", error);
    return error instanceof Error
      ? error.message
      : "Não foi possível gerar o arquivo. Tente copiar a tradução manualmente.";
  }

  async exportEntry(entry: TranslationEntry, project: Project | null, options: ExportOptions): Promise<boolean> {
    return this.export({
      title: entry.title,
      sourceText: entry.sourceText,
      translatedText: entry.translatedText,
      notes: entry.translatorNotes,
      settings: entrySettings(entry),
      chatHistory: entry.chatHistory,
      metadata: {
        originalFilename: project?.name,
        sourceLanguage: entry.sourceLanguage,
        targetLanguage: entry.targetLanguage,
        date: new Date(entry.updatedAt).toLocaleDateString("pt-BR"),
      },
    }, options);
  }

  async exportProject(project: Project, entries: TranslationEntry[], options: ExportOptions): Promise<boolean> {
    if (!entries.length) throw new Error("O projeto não possui traduções para exportar.");
    const sorted = [...entries].sort((a, b) => a.createdAt - b.createdAt);
    const section = (entry: TranslationEntry, text: string) => {
      const label = options.includePageSeparation ? `PÁGINA/SEÇÃO: ${entry.title}` : entry.title;
      return `--- ${label} ---\n\n${text}`;
    };
    return this.export({
      title: project.name,
      sourceText: sorted.map((entry) => section(entry, entry.sourceText)).join("\n\n"),
      translatedText: sorted.map((entry) => section(entry, entry.translatedText)).join("\n\n"),
      notes: sorted.flatMap((entry) => entry.translatorNotes.map((note) => `${entry.title}: ${note}`)),
      chatHistory: sorted.flatMap((entry) => entry.chatHistory),
      settings: commonSettings(sorted),
      metadata: {
        originalFilename: project.name,
        sourceLanguage: project.sourceLanguage,
        targetLanguage: project.targetLanguage,
        date: new Date().toLocaleDateString("pt-BR"),
      },
    }, options);
  }
}

function validateExport(data: ExportData, options: ExportOptions): void {
  if (options.format === "comparison" && (!data.sourceText || !data.translatedText)) {
    throw new Error("A comparação bilíngue exige texto original e tradução.");
  }
  if (options.includeTranslation && !data.translatedText) throw new Error("Não há tradução disponível para exportar.");
  if (options.includeOriginal && !data.sourceText) throw new Error("Não há texto original disponível para exportar.");
  if (!options.includeOriginal && !options.includeTranslation && !options.includeNotes && !options.includeChat) {
    throw new Error("Selecione ao menos uma seção de conteúdo para exportar.");
  }
}

function splitParagraphs(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split(/\n{2,}/);
}

function entrySettings(entry: TranslationEntry): TranslationSettings {
  return {
    sourceLanguage: entry.sourceLanguage,
    targetLanguage: entry.targetLanguage,
    mode: entry.translationMode,
    tone: entry.tone,
    culturalAdaptation: entry.culturalAdaptation,
    preserveNames: entry.preserveProperNames,
    showNotes: entry.showTranslatorNotes,
  };
}

function commonSettings(entries: TranslationEntry[]): TranslationSettings | undefined {
  const first = entries[0];
  if (!first) return undefined;
  const settings = entrySettings(first);
  return entries.every((entry) => JSON.stringify(entrySettings(entry)) === JSON.stringify(settings)) ? settings : undefined;
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("O navegador não permitiu copiar o texto.");
}

function addPdfComparison(
  pdf: import("jspdf").jsPDF,
  original: string,
  translation: string,
  layout: {
    margin: number;
    bottom: number;
    pageWidth: number;
    getY: () => number;
    setY: (value: number) => void;
  },
): void {
  const gap = 8;
  const width = (layout.pageWidth - layout.margin * 2 - gap) / 2;
  const rightX = layout.margin + width + gap;
  const lineHeight = 4.2;
  const originalParagraphs = splitParagraphs(original);
  const translatedParagraphs = splitParagraphs(translation);
  const count = Math.max(originalParagraphs.length, translatedParagraphs.length);
  let y = layout.getY();

  const addHeader = () => {
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(9);
    pdf.text("Original", layout.margin, y);
    pdf.text("Tradução", rightX, y);
    y += 6;
  };
  const nextPage = () => {
    pdf.addPage();
    y = 18;
    addHeader();
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8.5);
  };

  addHeader();
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(8.5);
  for (let index = 0; index < count; index += 1) {
    let left = pdf.splitTextToSize(originalParagraphs[index] ?? "", width) as string[];
    let right = pdf.splitTextToSize(translatedParagraphs[index] ?? "", width) as string[];
    if (!left.length) left = [""];
    if (!right.length) right = [""];

    while (left.length || right.length) {
      if (y + lineHeight > layout.bottom) nextPage();
      const capacity = Math.max(1, Math.floor((layout.bottom - y) / lineHeight));
      const lineCount = Math.min(Math.max(left.length, right.length), capacity);
      left.slice(0, lineCount).forEach((line, lineIndex) => pdf.text(line, layout.margin, y + lineIndex * lineHeight));
      right.slice(0, lineCount).forEach((line, lineIndex) => pdf.text(line, rightX, y + lineIndex * lineHeight));
      left = left.slice(lineCount);
      right = right.slice(lineCount);
      y += lineCount * lineHeight;
      if (left.length || right.length) nextPage();
    }
    y += 3;
  }
  layout.setY(y);
}

export const exportService = new ExportService();
