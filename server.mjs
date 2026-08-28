import 'dotenv/config';

import express from 'express';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const app = express();
const rootDir = path.dirname(fileURLToPath(import.meta.url));
const isProduction = process.argv.includes('--production') || process.env.NODE_ENV === 'production';
const portValue = Number.parseInt(process.env.PORT ?? '3000', 10);
const port = Number.isInteger(portValue) && portValue > 0 && portValue <= 65_535 ? portValue : 3000;
const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
const translationModel = normalizeModel(process.env.GEMINI_MODEL, 'gemini-3.7-flash');
const ocrModel = normalizeModel(process.env.GEMINI_OCR_MODEL, 'gemini-3.5-flash-lite');
const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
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

app.disable('x-powered-by');
if (process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

app.use((request, response, next) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (isProduction) {
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'self'; connect-src 'self'; font-src 'self' data:; form-action 'self'; frame-ancestors 'none'; img-src 'self' data: blob:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:",
    );
  }
  next();
});

app.use('/api', express.json({limit: '12mb', type: 'application/json'}));

app.get('/api/health', (_request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.json({
    status: 'ok',
    geminiConfigured: Boolean(apiKey),
    models: {translation: translationModel, ocr: ocrModel},
  });
});

app.post('/api/gemini', validateOrigin, applyRateLimit, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');

  if (!apiKey) {
    response.status(503).json({error: 'A API Gemini ainda não foi configurada no servidor.'});
    return;
  }

  try {
    const geminiRequest = buildGeminiRequest(request.body);
    const text = await callGemini(geminiRequest);
    response.json({text});
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 502;
    const message = error instanceof ApiError
      ? error.message
      : 'Não foi possível obter uma resposta do serviço de tradução.';

    if (!(error instanceof ApiError && error.status < 500)) {
      console.error('Gemini request failed:', error instanceof Error ? error.message : error);
    }
    response.status(status).json({error: message});
  }
});

app.use('/api', (_request, response) => {
  response.status(404).json({error: 'Endpoint não encontrado.'});
});

if (isProduction) {
  const distDir = path.join(rootDir, 'dist');
  app.use(express.static(distDir, {
    index: false,
    maxAge: '1y',
    immutable: true,
    setHeaders(response, filePath) {
      if (filePath.endsWith('index.html')) {
        response.setHeader('Cache-Control', 'no-cache');
      }
    },
  }));
  app.use((_request, response) => {
    response.setHeader('Cache-Control', 'no-cache');
    response.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  const {createServer} = await import('vite');
  const vite = await createServer({
    root: rootDir,
    appType: 'spa',
    server: {middlewareMode: true},
  });
  app.use(vite.middlewares);
}

app.use((error, _request, response, _next) => {
  const tooLarge = error?.type === 'entity.too.large';
  const invalidJson = error instanceof SyntaxError && 'body' in error;
  const status = tooLarge ? 413 : invalidJson ? 400 : 500;
  const message = tooLarge
    ? 'A solicitação excede o limite permitido.'
    : invalidJson
      ? 'A solicitação contém JSON inválido.'
      : 'O servidor não conseguiu processar a solicitação.';
  response.status(status).json({error: message});
});

app.listen(port, () => {
  console.log(`Tradutor disponível em http://localhost:${port}`);
  if (!apiKey) {
    console.warn('GEMINI_API_KEY não está configurada; tradução e OCR ficarão indisponíveis.');
  }
});

function normalizeModel(value, fallback) {
  const model = value?.trim() || fallback;
  return /^[a-zA-Z0-9._-]+$/.test(model) ? model : fallback;
}

function validateOrigin(request, response, next) {
  const origin = request.get('origin');
  if (!origin) {
    next();
    return;
  }

  const forwardedProtocol = request.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const protocol = forwardedProtocol || request.protocol;
  const ownOrigin = `${protocol}://${request.get('host')}`;
  if (origin === ownOrigin || allowedOrigins.has(origin)) {
    next();
    return;
  }

  response.status(403).json({error: 'Origem não autorizada.'});
}

function applyRateLimit(request, response, next) {
  const now = Date.now();
  const key = request.ip || request.socket.remoteAddress || 'unknown';
  const current = requestBuckets.get(key);

  if (!current || now >= current.resetAt) {
    requestBuckets.set(key, {count: 1, resetAt: now + RATE_WINDOW_MS});
  } else {
    current.count += 1;
    if (current.count > RATE_LIMIT) {
      const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      response.setHeader('Retry-After', String(retryAfter));
      response.status(429).json({error: 'Muitas solicitações. Aguarde alguns minutos e tente novamente.'});
      return;
    }
  }

  if (requestBuckets.size > 2_000) {
    for (const [bucketKey, bucket] of requestBuckets) {
      if (now >= bucket.resetAt) requestBuckets.delete(bucketKey);
    }
  }

  next();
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
    if (typeof body.imageBase64 !== 'string' || body.imageBase64.length === 0 || body.imageBase64.length > 10_000_000) {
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
