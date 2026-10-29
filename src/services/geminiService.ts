import { GoogleGenAI } from "@google/genai";

export function getApiKey(): string {
  const key = (typeof process !== "undefined" && process.env && process.env.GEMINI_API_KEY) || "";
  return key.trim();
}

export interface TranslationSettings {
  sourceLanguage: string;
  targetLanguage: string;
  mode: string;
  tone: string;
  culturalAdaptation: string;
  preserveNames: boolean;
  showNotes: boolean;
}

export interface TranslationResult {
  translatedText: string;
  detectedLanguage?: string;
  notes: string[];
  adaptedExpressions?: { original: string; adapted: string; explanation: string }[];
  toneDetected?: string;
  translationStrategy?: string;
  modelUsed?: string;
}

const CANDIDATE_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
  "gemini-2.0-flash-exp",
  "gemini-1.5-pro",
  "gemini-3-flash-preview"
];

const LEXICAL_GUARDRAILS = [
  { pattern: /\bsuco de cadáver\b/gi, replacement: "fluidos de cadáver" },
  { pattern: /\bcaldo de cadáver\b/gi, replacement: "fluidos de cadáver" },
  { pattern: /\brosto por fazer\b/gi, replacement: "rosto mal barbeado" },
  { pattern: /\bexpressão no rosto mal barbeado completamente vazia\b/gi, replacement: "a expressão em seu rosto mal barbeado estava completamente vazia" },
  { pattern: /\bexpressão no rosto barbado completamente vazia\b/gi, replacement: "a expressão em seu rosto mal barbeado estava completamente vazia" },
  { pattern: /\bfico em choque\b/gi, replacement: "fico impressionada" },
  { pattern: /^É divino\.$/gim, replacement: "É um paraíso." },
  { pattern: /\buma gota salgada escorre\b/gi, replacement: "uma gota de suor escorre" },
  { pattern: /\bnecropsia\b/gi, replacement: "dissecação" },
  { pattern: /\bum boxeador\b/gi, replacement: "uma boxeadora" },
  { pattern: /\buma loba solitária\b/gi, replacement: "uma pessoa solitária" },
];

const SUSPENSE_BREAK_PATTERNS: RegExp[] = [
  /([\u2026.!?])\s+(Um estampido\.)/g,
  /([\u2026.!?])\s+(O que foi aquilo\?)/g,
  /([\u2026.!?])\s+(O que foi isso\?)/g,
  /([\u2026.!?])\s+(Uma arma\.)/g,
  /([\u2026.!?])\s+(Meu Deus\.)/g,
  /([\u2026.!?])\s+(Oh, meu Deus\.)/g,
  /(Ele já disparou esta arma (?:hoje à noite|esta noite)\.)\s+(Meu Deus\.|Oh, meu Deus\.)/g,
  /(É mais como(?:\.{3}|…))\s+(Um [A-Za-zÀ-ÿ]+\.)/g,
  /(A única coisa que consigo (?:imaginar|pensar) é(?:\.{3}|…))\s+(Uma arma\.)/g,
];

function normalizeSuspenseBreaks(text: string): string {
  let normalized = text;

  for (const pattern of SUSPENSE_BREAK_PATTERNS) {
    normalized = normalized.replace(pattern, "$1\n\n$2");
  }

  normalized = normalized
    .replace(/(— O que[—….]?)\s+(Antes que eu consiga completar)/g, "$1\n\n$2")
    .replace(/(Graças a Deus — [^.?!]+\.)\s+(Talvez ele consiga)/g, "$1\n\n$2")
    .replace(/(Dou um passo para trás\.)\s+(— O que[—….]?)/g, "$1\n\n$2")
    .replace(/(Agatha está morta\.)\s+(— )/g, "$1\n\n$2");

  return normalized;
}

function applyLexicalGuardrails(text: string): string {
  let refined = text;
  for (const guardrail of LEXICAL_GUARDRAILS) {
    refined = refined.replace(guardrail.pattern, guardrail.replacement);
  }
  return refined;
}

/**
 * 1. validateTranslationInput(text)
 * Valida a entrada do usuário antes de iniciar a tradução.
 */
export function validateTranslationInput(text: string): string | null {
  const trimmedText = text?.trim() || "";
  if (trimmedText.length === 0) {
    return "Insira um trecho para iniciar a tradução.";
  }
  if (trimmedText.length < 3) {
    return "O texto inserido é muito curto para uma tradução literária significativa.";
  }
  return null;
}

/**
 * 2. buildTranslationPrompt(text, settings)
 * Monta o prompt interno completo de tradução literária contextual.
 */
export function buildTranslationPrompt(text: string, settings: TranslationSettings): string {
  const {
    sourceLanguage,
    targetLanguage,
    mode,
    tone,
    culturalAdaptation,
    preserveNames,
    showNotes
  } = settings;

  return `
PAPEL DA IA:
Você é um Tradutor Literário de Elite e Revisor Editorial Sênior, especializado em ficção de suspense contemporânea para o mercado brasileiro.
Seu princípio fundamental é: "A tradução não deve parecer uma tradução, mas sim prosa literária original, tensa e fluida, escrita nativamente em Português Brasileiro."

OBJETIVO:
Produzir uma tradução de altíssima qualidade literária que preserve a alma, o subtexto e o ritmo do original, eliminando qualquer rastro de "texto processado" ou escolhas mecânicas.

CONFIGURAÇÕES DE TRADUÇÃO:
- Idioma de Origem: ${sourceLanguage === "auto" ? "Detectar automaticamente" : sourceLanguage}
- Idioma de Destino: ${targetLanguage}
- Modo de Tradução: ${mode}
- Tom Desejado: ${tone}
- Nível de Adaptação Cultural: ${culturalAdaptation}
- Preservar Nomes Próprios: ${preserveNames ? "Sim" : "Não"}

ORDEM DE PRIORIDADE (Siga rigorosamente):
1. PRESERVAÇÃO ARQUITETÔNICA: Mantenha rigorosamente parágrafos curtos e frases de impacto isoladas.
2. NATURALIDADE LITERÁRIA (PT-BR): O texto deve soar como suspense contemporâneo brasileiro (inteligente, direto, tenso, fluido).
3. VOZ NARRATIVA: Mantenha a coerência tonal da narradora (observadora, tensa, ocasionalmente irônica).
4. PRECISÃO LEXICAL: Evite calques do inglês e escolhas que soem artificiais ou involuntariamente cômicas.
5. RITMO E TIMING: Preserve a cadência e a respiração do texto original.

REGRAS DE OURO:
- EVITE O CÔMICO INVOLUNTÁRIO: Se uma escolha lexical soar estranha ou grotesca fora de propósito (ex: "suco de cadáver"), substitua por algo natural e imersivo.
- DESCRIÇÕES NATURAIS: Descrições de corpo, rosto e barba devem usar expressões idiomáticas brasileiras (ex: "barba por fazer" em vez de "rosto por fazer"; "suor frio" em vez de "transpiração gélida" se for mais natural).
- DIÁLOGOS VIVOS: Diálogos devem soar como fala real, com oralidade natural e espontaneidade.
- EXEMPLOS DE BOAS ESCOLHAS:
  - "I'm in awe" -> "Estou impressionado"
  - preserve microparágrafos como: "Um estampido." / "O que foi aquilo?" / "Uma arma." / "Meu Deus."
- NUANCE EXATA: Diferencie pavor de susto, ou espanto de horror. Escolha o termo com a carga emocional precisa.
- SEM SOLENIDADE EXCESSIVA: A narradora é humana e tensa, não uma acadêmica empolada. Evite elevação desnecessária.

REVISÃO EDITORIAL FINAL (FILTRO SILENCIOSO):
Antes de finalizar a resposta, revise mentalmente:
- "Isso soa como português literário natural?"
- "Essa palavra chama atenção por ser esquisita ou por ser precisa?"
- "A tensão foi preservada sem soar melodramática ou técnica demais?"
- "Os microparágrafos de suspense foram mantidos?"

TEXTO PARA TRADUÇÃO:
"""
${text}
"""

INSTRUÇÃO DE FORMATO DE SAÍDA (JSON):
Retorne estritamente um objeto JSON com esta estrutura. No campo "translation", use \\n para representar quebras de linha.
{
  "detected_source_language": "string",
  "translation": "string",
  "translator_notes": ["string"],
  "adapted_expressions": [
    { "original": "string", "adapted": "string", "explanation": "string" }
  ],
  "tone_detected": "string",
  "translation_strategy": "string"
}

REGRAS DE SAÍDA:
- "translation": O texto traduzido completo.
- "translator_notes": Notas curtas e elegantes sobre escolhas difíceis (apenas se showNotes for true). Garanta que a nota seja coerente com o texto final entregue.
- "adapted_expressions": Lista de expressões idiomáticas ou regionais que foram adaptadas.
- "tone_detected": O tom que você identificou no original.
- "translation_strategy": Breve descrição da estratégia adotada para este trecho.
- Não inclua texto fora do JSON.
`.trim();
}

/**
 * 3. callTranslationModel(prompt)
 * Envia o prompt para o modelo configurado no Google AI Studio com lógica de fallback de modelos e re-tentativa.
 */
export async function callTranslationModel(prompt: string, retriesPerModel: number = 1): Promise<{ text: string, modelUsed: string }> {
  const apiKey = getApiKey();
  if (!apiKey || apiKey.length < 5) {
    throw new Error("CONFIG_ERROR: Chave de API do Gemini não encontrada ou inválida. Verifique suas configurações.");
  }

  const ai = new GoogleGenAI({ apiKey });
  let lastError: any = null;
  let modelsTried: string[] = [];

  for (const modelName of CANDIDATE_MODELS) {
    modelsTried.push(modelName);
    
    for (let i = 0; i <= retriesPerModel; i++) {
      try {
        console.log(`[GeminiService] Tentando modelo: ${modelName} (Tentativa ${i + 1})...`);
        
        const response = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            systemInstruction: "Você é um Tradutor Literário de Elite e Revisor Editorial Sênior. Sua prioridade é a precisão lexical e a naturalidade absoluta do Português Brasileiro contemporâneo. Garanta que a arquitetura textual original seja preservada, mas priorize que o texto soe como prosa literária nativa, tensa e fluida. Responda sempre em JSON.",
            responseMimeType: "application/json",
          },
        });

        if (!response.text) {
          console.warn(`[GeminiService] Modelo ${modelName} retornou resposta vazia.`);
          continue;
        }

        console.log(`[GeminiService] Sucesso com o modelo: ${modelName}`);
        return { text: response.text, modelUsed: modelName };

      } catch (error: any) {
        lastError = error;
        const errorMsg = error.message || "";
        const isPermissionError = errorMsg.includes("403") || errorMsg.includes("PERMISSION_DENIED") || errorMsg.toLowerCase().includes("permission");
        const isNotFoundError = errorMsg.includes("404") || errorMsg.includes("NOT_FOUND") || errorMsg.toLowerCase().includes("not found");
        const isQuotaError = errorMsg.includes("429") || errorMsg.toLowerCase().includes("quota");
        const isServiceUnavailable = errorMsg.includes("503") || errorMsg.includes("500");

        console.error(`[GeminiService] Erro no modelo ${modelName}:`, {
          message: errorMsg,
          attempt: i + 1,
          isPermissionError,
          isNotFoundError,
          isQuotaError
        });

        // Se for erro de permissão (403) ou modelo não encontrado (404), pula para o próximo modelo IMEDIATAMENTE
        if (isPermissionError || isNotFoundError) {
          console.warn(`[GeminiService] Modelo ${modelName} indisponível (${isPermissionError ? '403' : '404'}). Tentando próximo modelo...`);
          break; // Sai do loop de retries deste modelo e vai para o próximo modelName
        }

        // Se for erro de quota ou serviço, espera antes da próxima tentativa
        if (isQuotaError || isServiceUnavailable) {
          const waitTime = isQuotaError ? 2000 * (i + 1) : 1000;
          await new Promise(r => setTimeout(r, waitTime));
        } else if (i < retriesPerModel) {
          await new Promise(r => setTimeout(r, 500));
        }
      }
    }
  }

  // Se chegou aqui, todos os modelos falharam
  const finalErrorMsg = lastError?.message || "Erro desconhecido";
  
  if (finalErrorMsg.includes("403") || finalErrorMsg.includes("PERMISSION_DENIED")) {
    throw new Error(`AUTH_ERROR: Não foi possível acessar nenhum modelo Gemini autorizado com a chave atual. Modelos tentados: ${modelsTried.join(", ")}. Verifique se sua chave tem permissão para estas variantes.`);
  }

  if (finalErrorMsg.includes("429")) {
    throw new Error("QUOTA_ERROR: Limite de requisições excedido. Por favor, aguarde um momento antes de tentar novamente.");
  }

  if (lastError?.message?.includes("safety")) {
    throw new Error("SAFETY_ERROR: O conteúdo foi bloqueado pelos filtros de segurança do modelo.");
  }

  throw new Error(`TECH_ERROR: Falha técnica após tentar vários modelos (${modelsTried.join(", ")}). Último erro: ${finalErrorMsg}`);
}

/**
 * 4. parseTranslationResponse(rawResponse)
 * Extrai a estrutura da resposta do modelo com fallbacks robustos.
 */
export function parseTranslationResponse(rawResponse: string): TranslationResult {
  let jsonString = "";
  try {
    // Limpeza básica para remover possíveis caracteres invisíveis ou lixo
    const cleanResponse = rawResponse.trim();
    
    // Tenta extrair o JSON se houver texto extra (Markdown code blocks)
    // Usamos um método mais robusto para encontrar o objeto JSON balanceado
    const startIdx = cleanResponse.indexOf('{');
    const endIdx = cleanResponse.lastIndexOf('}');
    
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      const potentialJson = cleanResponse.substring(startIdx, endIdx + 1);
      
      // Se houver caracteres extras depois do JSON, o JSON.parse falha.
      // Tentamos encontrar o JSON válido mais longo começando do primeiro {
      try {
        const parsed = JSON.parse(potentialJson);
        return processParsedResponse(parsed);
      } catch (e) {
        // Se falhou, tentamos limpar caracteres extras no final de forma iterativa (caso o modelo tenha repetido chaves)
        let tempJson = potentialJson;
        while (tempJson.length > 0 && tempJson.lastIndexOf('}') !== -1) {
          try {
            const parsed = JSON.parse(tempJson);
            return processParsedResponse(parsed);
          } catch (innerE) {
            tempJson = tempJson.substring(0, tempJson.lastIndexOf('}'));
            if (tempJson.lastIndexOf('}') === -1) break;
            tempJson = tempJson.substring(0, tempJson.lastIndexOf('}') + 1);
          }
        }
      }
    }
    
    // Se não encontrou por índice ou falhou no loop, tenta o regex original
    const jsonMatch = cleanResponse.match(/\{[\s\S]*\}/);
    jsonString = jsonMatch ? jsonMatch[0] : cleanResponse;
    const parsed = JSON.parse(jsonString);
    return processParsedResponse(parsed);

  } catch (error) {
    console.error("Erro ao interpretar resposta:", error, rawResponse);
    return handleParsingError(rawResponse);
  }
}

/**
 * Auxiliar para processar o objeto JSON já parseado
 */
function processParsedResponse(parsed: any): TranslationResult {
  // Validação mais flexível dos campos
  const translation = parsed.translation || parsed.translatedText || parsed.text || "";
  
  if (!translation || typeof translation !== "string" || translation.length < 2) {
    throw new Error("Conteúdo de tradução ausente ou inválido no JSON.");
  }

  // Limpeza final de ortografia comum em títulos e normalização de quebras
  const finalTranslation = applyLexicalGuardrails(translation)
    .replace(/PROLÓGO/g, "PRÓLOGO")
    .replace(/Prológo/g, "Prólogo")
    .replace(/prológo/g, "prólogo");

  const normalizedTranslation = normalizeSuspenseBreaks(finalTranslation)
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    translatedText: normalizedTranslation,
    detectedLanguage: parsed.detected_source_language || parsed.language || "Não identificado",
    notes: Array.isArray(parsed.translator_notes) ? parsed.translator_notes : 
           Array.isArray(parsed.notes) ? parsed.notes : [],
    adaptedExpressions: Array.isArray(parsed.adapted_expressions) ? parsed.adapted_expressions : [],
    toneDetected: parsed.tone_detected || "",
    translationStrategy: parsed.translation_strategy || "",
    modelUsed: parsed.modelUsed || ""
  };
}

/**
 * Auxiliar para lidar com erros de parsing com fallbacks
 */
function handleParsingError(rawResponse: string): TranslationResult {
  // Fallback agressivo: se não for JSON mas houver texto substancial, usa o texto bruto
  const fallbackText = rawResponse
    .replace(/```json/g, "")
    .replace(/```/g, "")
    .replace(/\{"translation":/g, "")
    .replace(/"detected_source_language":.*?,/g, "")
    .replace(/"translator_notes":.*?\]/g, "")
    .replace(/"adapted_expressions":.*?\]/g, "")
    .replace(/"tone_detected":.*?,/g, "")
    .replace(/"translation_strategy":.*?,/g, "")
    .replace(/\}/g, "")
    .trim();

  if (fallbackText.length > 20) {
    return {
      translatedText: fallbackText,
      detectedLanguage: "Não identificado",
      notes: ["Nota: A resposta do modelo não estava em formato JSON perfeito, mas o texto foi recuperado."],
      adaptedExpressions: [],
      toneDetected: "Desconhecido",
      translationStrategy: "Recuperação de emergência"
    };
  }
  
  throw new Error("Recebemos uma resposta malformada do modelo que não pôde ser recuperada.");
}

/**
 * translateTextFallback(text, settings)
 * Versão simplificada da tradução para casos de falha persistente.
 * Foca em estabilidade e retorno direto.
 */
export async function translateTextFallback(
  text: string,
  settings: TranslationSettings
): Promise<TranslationResult> {
  const prompt = `Traduza o seguinte texto literário de ${settings.sourceLanguage} para ${settings.targetLanguage}.
Mantenha o tom ${settings.tone} e o modo ${settings.mode}.
PRESERVE A FORMATAÇÃO ORIGINAL (parágrafos e quebras de linha).
MANTENHA frases isoladas de suspense como "Um estampido.", "O que foi aquilo?", "Uma arma." e "Meu Deus." em parágrafos próprios, quando presentes.

TEXTO:
"""
${text}
"""

Retorne APENAS o JSON:
{
  "translation": "texto traduzido aqui",
  "detected_source_language": "idioma",
  "translator_notes": [],
  "adapted_expressions": [],
  "tone_detected": "",
  "translation_strategy": "fallback"
}`;

  const response = await callTranslationModel(prompt, 1);
  const parsed = parseTranslationResponse(response.text);
  parsed.modelUsed = response.modelUsed;
  return parsed;
}

/**
 * Função orquestradora (antiga translateText refatorada)
 */
export async function translateText(
  text: string,
  settings: TranslationSettings,
  onProgress?: (message: string) => void,
  forceStructure: boolean = false
): Promise<TranslationResult> {
  // 1. Validar entrada
  const validationError = validateTranslationInput(text);
  if (validationError) {
    throw new Error(validationError);
  }

  // 2. Montar prompt
  let prompt = buildTranslationPrompt(text, settings);
  
  if (forceStructure) {
    prompt += "\n\nAVISO DE REVISÃO ESTRUTURAL: O bloco anterior foi rejeitado por fusão de parágrafos. NESTE BLOCO, é MANDATÁRIO manter exatamente a mesma quantidade de quebras de linha e parágrafos do original. NÃO UNA LINHAS INDEPENDENTES.";
  }

  // 3. Chamar modelo (com mensagens de progresso)
  onProgress?.("Analisando sentido, tom e intenção...");
  await new Promise(r => setTimeout(r, 800));
  
  onProgress?.("Interpretando atmosfera e nuances culturais...");
  const response = await callTranslationModel(prompt);
  
  onProgress?.("Refinando voz narrativa e naturalidade...");
  await new Promise(r => setTimeout(r, 600));
  
  onProgress?.("Finalizando tradução literária...");
  
  // 4. Interpretar resposta
  const parsed = parseTranslationResponse(response.text);
  parsed.modelUsed = response.modelUsed;
  return parsed;
}

export interface ChatMessage {
  role: "user" | "model";
  text: string;
}

export interface ChatContext {
  sourceText: string;
  currentTranslation: string;
  settings: TranslationSettings;
  notes: string[];
  history: ChatMessage[];
}

/**
 * buildTranslationChatPrompt(context, userMessage)
 * Monta o prompt interno para o assistente de apoio tradutório.
 */
export function buildTranslationChatPrompt(context: ChatContext, userMessage: string): string {
  const { sourceText, currentTranslation, settings, notes, history } = context;

  let prompt = `Você é um Consultor de Tradução Literária e Revisor Editorial de elite.
Seu objetivo é auxiliar o tradutor a refinar, entender e melhorar a tradução de uma obra literária.
Você tem acesso ao contexto completo do trabalho atual.

CONTEXTO DA OBRA:
- Texto Original:
"""
${sourceText || "(Nenhum texto inserido ainda)"}
"""

- Tradução Atual:
"""
${currentTranslation || "(Nenhum texto traduzido ainda)"}
"""

CONFIGURAÇÕES DE TRADUÇÃO UTILIZADAS:
- Idioma: ${settings.sourceLanguage} -> ${settings.targetLanguage}
- Modo: ${settings.mode}
- Tom: ${settings.tone}
- Adaptação Cultural: ${settings.culturalAdaptation}
- Preservar Nomes: ${settings.preserveNames ? "Sim" : "Não"}

NOTAS DO TRADUTOR (IA):
${notes.length > 0 ? notes.map(n => `- ${n}`).join("\n") : "Nenhuma nota gerada."}

HISTÓRICO RECENTE DA CONVERSA:
${history.map(m => `${m.role === "user" ? "Usuário" : "Assistente"}: ${m.text}`).join("\n")}

PEDIDO DO USUÁRIO:
"${userMessage}"

INSTRUÇÕES DE COMPORTAMENTO:
1. FOCO LITERÁRIO: Responda como um especialista em literatura e tradução. Fale sobre ritmo, voz, nuances, subtexto e escolhas lexicais.
2. ANALÍTICO E ÚTIL: Se o usuário pedir uma explicação, seja profundo e justifique com base no texto. Se pedir reescrita, forneça o texto refinado.
3. ALTERNATIVAS: Ao sugerir alternativas, explique brevemente a diferença de efeito entre elas (ex: "esta é mais lírica", "esta é mais direta").
4. CONTEXTUAL: Use sempre o texto original e a tradução atual como referência. Não dê respostas genéricas.
5. FORMATO: Mantenha a resposta clara e bem formatada. Use negrito para destacar termos e listas para alternativas.
6. INTENÇÃO: Identifique se o usuário quer uma explicação, uma nova versão, uma comparação ou uma análise técnica.

Se o usuário pedir para mudar algo na tradução, forneça a nova versão claramente.
Se o usuário perguntar "por que", explique a lógica cultural ou linguística por trás da escolha.

Responda agora ao pedido do usuário de forma profissional e inspiradora.`;

  return prompt;
}

/**
 * callChatModel(prompt)
 * Envia o prompt do chat para o modelo.
 */
export async function callChatModel(prompt: string): Promise<string> {
  const apiKey = getApiKey();
  if (!apiKey || apiKey.length < 5) {
    throw new Error("API_KEY_MISSING: Verifique sua chave de acesso.");
  }

  const ai = new GoogleGenAI({ apiKey });
  let lastError: any = null;

  for (const modelName of CANDIDATE_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          systemInstruction: "Você é um Consultor de Tradução Literária de elite. Sua missão é ajudar o usuário a atingir a perfeição estética e narrativa em suas traduções.",
        },
      });

      return response.text || "Não foi possível gerar uma resposta.";
    } catch (error: any) {
      lastError = error;
      const errorMsg = error.message || "";
      if (
        errorMsg.includes("403") || 
        errorMsg.includes("PERMISSION_DENIED") ||
        errorMsg.includes("404") ||
        errorMsg.includes("NOT_FOUND")
      ) {
        console.warn(`[Chat] Modelo ${modelName} sem acesso/não encontrado, tentando fallback...`);
        continue;
      }
      console.error(`[Chat] Erro no modelo ${modelName}:`, error);
    }
  }

  throw new Error(`Não foi possível responder agora. Falha em todos os modelos. Último erro: ${lastError?.message || "Desconhecido"}`);
}

/**
 * performOcrOnImage(base64Image, mimeType)
 * Usa o Gemini Vision para extrair texto de uma imagem (OCR literário).
 */
export async function performOcrOnImage(base64Image: string, mimeType: string = "image/jpeg"): Promise<string> {
  const apiKey = getApiKey();
  if (!apiKey || apiKey.length < 5) {
    throw new Error("API_KEY_MISSING: Verifique sua chave de acesso.");
  }

  const ai = new GoogleGenAI({ apiKey });
  let lastError: any = null;

  for (const modelName of CANDIDATE_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: [
          {
            inlineData: {
              data: base64Image,
              mimeType: mimeType
            }
          },
          {
            text: "Transcreva todo o texto visível nesta imagem. Preserve a estrutura de parágrafos e a pontuação original. Se for uma página de livro, mantenha a fidelidade ao texto literário. Retorne apenas o texto transcrito, sem comentários adicionais."
          }
        ],
        config: {
          systemInstruction: "Você é um especialista em OCR literário de alta precisão.",
        },
      });

      return response.text || "";
    } catch (error: any) {
      lastError = error;
      const errorMsg = error.message || "";
      if (
        errorMsg.includes("403") || 
        errorMsg.includes("PERMISSION_DENIED") ||
        errorMsg.includes("404") ||
        errorMsg.includes("NOT_FOUND")
      ) {
        console.warn(`[OCR] Modelo ${modelName} sem acesso/não encontrado, tentando fallback...`);
        continue;
      }
      console.error(`[OCR] Erro no modelo ${modelName}:`, error);
    }
  }

  throw new Error(`Não foi possível extrair o texto desta imagem. Falha em todos os modelos compatíveis. Último erro: ${lastError?.message || "Desconhecido"}`);
}
