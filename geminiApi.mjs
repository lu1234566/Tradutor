import 'dotenv/config';

export const MAX_JSON_BODY_BYTES = 4_000_000;

const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
const translationModel = normalizeModel(process.env.GEMINI_MODEL, 'gemini-3.7-flash');
const ocrModel = normalizeModel(process.env.GEMINI_OCR_MODEL, 'gemini-3.5-flash-lite');
const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map(normalizeConfiguredOrigin)
    .filter(Boolean),
);

const TRANSLATION_SCHEMA = {
  type: 'OBJECT',
  required: [
    'detected_source_language',
    'translation',
    'translator_notes',
    'adapted_expressions',
    'tone_detected',
    'translation_strategy',
  ],
  properties: {
    detected_source_language: {type: 'STRING'},
    translation: {type: 'STRING'},
    translator_notes: {type: 'ARRAY', items: {type: 'STRING'}},
    adapted_expressions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['original', 'adapted', 'explanation'],
        properties: {
          original: {type: 'STRING'},
          adapted: {type: 'STRING'},
          explanation: {type: 'STRING'},
        },
      },
    },
    tone_detected: {type: 'STRING'},
    translation_strategy: {type: 'STRING'},
  },
};

const requestBuckets = new Map();
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT = 60;

export const CONTENT_SECURITY_POLICY = "default-src 'self'; base-uri 'self'; connect-src 'self'; font-src 'self' data:; form-action 'self'; frame-ancestors 'none'; img-src 'self' data: blob:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:";

export function applySecurityHeaders(response, {includeContentSecurityPolicy = false} = {}) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (includeContentSecurityPolicy) {
    response.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  }
}

export function getHealthPayload() {
  return {
    status: 'ok',
    geminiConfigured: Boolean(apiKey),
    models: {translation: translationModel, ocr: ocrModel},
  };
}

export function isGeminiConfigured() {
  return Boolean(apiKey);
}

export async function processGeminiRequest({body, origin, protocol, host, ip}) {
  const headers = {'Cache-Control': 'no-store'};

  if (!isAllowedOrigin({origin, protocol, host})) {
    return apiResponse(403, 'Origem não autorizada.', headers);
  }

  const retryAfter = takeRateLimitSlot(ip);
  if (retryAfter !== null) {
    return apiResponse(
      429,
      'Muitas solicitações. Aguarde alguns minutos e tente novamente.',
      {...headers, 'Retry-After': String(retryAfter)},
    );
  }

  if (!apiKey) {
    return apiResponse(503, 'A API Gemini ainda não foi configurada no servidor.', headers);
  }

  try {
    const geminiRequest = buildGeminiRequest(body);
    const text = await callGemini(geminiRequest);
    return {status: 200, headers, body: {text}};
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 502;
    const message = error instanceof ApiError
      ? error.message
      : 'Não foi possível obter uma resposta do serviço de tradução.';

    if (!(error instanceof ApiError && error.status < 500)) {
      console.error('Gemini request failed:', error instanceof Error ? error.message : error);
    }
    return apiResponse(status, message, headers);
  }
}

function apiResponse(status, error, headers) {
  return {status, headers, body: {error}};
}

function normalizeModel(value, fallback) {
  const model = value?.trim() || fallback;
  return /^[a-zA-Z0-9._-]+$/.test(model) ? model : fallback;
}

function normalizeConfiguredOrigin(value) {
  const origin = value.trim();
  if (!origin) return '';
  try {
    return new URL(origin).origin;
  } catch {
    return '';
  }
}

function isAllowedOrigin({origin, protocol, host}) {
  if (!origin) return true;

  let normalizedOrigin;
  try {
    normalizedOrigin = new URL(origin).origin;
  } catch {
    return false;
  }

  const normalizedProtocol = String(protocol || 'https').split(',')[0].trim();
  const normalizedHost = String(host || '').split(',')[0].trim();
  let ownOrigin = '';
  if (normalizedHost) {
    try {
      ownOrigin = new URL(`${normalizedProtocol}://${normalizedHost}`).origin;
    } catch {
      ownOrigin = '';
    }
  }

  return normalizedOrigin === ownOrigin || allowedOrigins.has(normalizedOrigin);
}

function takeRateLimitSlot(ip) {
  const now = Date.now();
  const key = String(ip || 'unknown').slice(0, 200);
  const current = requestBuckets.get(key);

  if (!current || now >= current.resetAt) {
    requestBuckets.set(key, {count: 1, resetAt: now + RATE_WINDOW_MS});
  } else {
    current.count += 1;
    if (current.count > RATE_LIMIT) {
      return Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    }
  }

  if (requestBuckets.size > 2_000) {
    for (const [bucketKey, bucket] of requestBuckets) {
      if (now >= bucket.resetAt) requestBuckets.delete(bucketKey);
    }
  }
  return null;
}

function buildGeminiRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'Solicitação inválida.');
  }

  const {action} = body;
  if (action === 'translate') {
    const prompt = validateText(body.prompt, 500_000, 'texto para tradução');
    return {
      model: translationModel,
      systemInstruction: 'Você é um tradutor literário e revisor editorial criterioso. Siga as configurações recebidas, preserve significado, estrutura e voz, e não invente fatos. Responda somente no JSON solicitado.',
      parts: [{text: prompt}],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: TRANSLATION_SCHEMA,
        temperature: 0.35,
      },
    };
  }

  if (action === 'chat') {
    const prompt = validateText(body.prompt, 120_000, 'mensagem');
    return {
      model: translationModel,
      systemInstruction: 'Você é um assistente editorial especializado em tradução. Responda de forma clara e concisa, sem Markdown complexo, e nunca afirme ter alterado um texto quando apenas sugeriu uma alteração.',
      parts: [{text: prompt}],
      generationConfig: {temperature: 0.4},
    };
  }

  if (action === 'ocr') {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(body.mimeType)) {
      throw new ApiError(400, 'Formato de imagem não suportado para OCR.');
    }
    if (typeof body.imageBase64 !== 'string' || body.imageBase64.length === 0 || body.imageBase64.length > 3_500_000) {
      throw new ApiError(400, 'Imagem inválida ou muito grande para OCR.');
    }
    const imageBase64 = body.imageBase64.replace(/\s/g, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) {
      throw new ApiError(400, 'Os dados da imagem são inválidos.');
    }
    return {
      model: ocrModel,
      systemInstruction: 'Extraia texto visível com fidelidade. Preserve parágrafos e quebras de linha. Não traduza, resuma nem comente.',
      parts: [
        {text: 'Transcreva todo o texto visível nesta página. Retorne somente a transcrição.'},
        {inlineData: {mimeType: body.mimeType, data: imageBase64}},
      ],
      generationConfig: {temperature: 0},
    };
  }

  throw new ApiError(400, 'Ação de IA desconhecida.');
}

function validateText(value, maxLength, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ApiError(400, `O campo ${label} é obrigatório.`);
  }
  if (value.length > maxLength) {
    throw new ApiError(413, `O campo ${label} excede o limite permitido.`);
  }
  return value;
}

async function callGemini({model, systemInstruction, parts, generationConfig}) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let lastStatus = 502;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {parts: [{text: systemInstruction}]},
          contents: [{role: 'user', parts}],
          generationConfig,
        }),
        signal: AbortSignal.timeout(90_000),
      });

      lastStatus = response.status;
      if (!response.ok) {
        if ([429, 500, 502, 503, 504].includes(response.status) && attempt < 2) {
          await delay(500 * (2 ** attempt));
          continue;
        }
        throw mapUpstreamError(response.status);
      }

      const data = await response.json();
      const text = data?.candidates?.[0]?.content?.parts
        ?.map((part) => part.text)
        .filter((part) => typeof part === 'string')
        .join('')
        .trim();

      if (!text) {
        const blocked = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason;
        if (blocked === 'SAFETY' || blocked === 'PROHIBITED_CONTENT') {
          throw new ApiError(422, 'O conteúdo foi bloqueado pelos filtros de segurança do modelo.');
        }
        throw new ApiError(502, 'O modelo retornou uma resposta vazia.');
      }
      return text;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (attempt === 2) {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
          throw new ApiError(504, 'O serviço de tradução demorou demais para responder.');
        }
        throw new ApiError(lastStatus >= 400 ? 502 : lastStatus, 'Falha temporária ao acessar o serviço de tradução.');
      }
      await delay(500 * (2 ** attempt));
    }
  }

  throw new ApiError(502, 'Falha temporária ao acessar o serviço de tradução.');
}

function mapUpstreamError(status) {
  if (status === 400) return new ApiError(502, 'O serviço de tradução rejeitou a solicitação.');
  if (status === 401 || status === 403) return new ApiError(503, 'A credencial do serviço de tradução é inválida ou não tem permissão.');
  if (status === 429) return new ApiError(429, 'O serviço de tradução está temporariamente sobrecarregado. Tente novamente em instantes.');
  return new ApiError(502, 'O serviço de tradução está temporariamente indisponível.');
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
