import express from 'express';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  MAX_JSON_BODY_BYTES,
  applySecurityHeaders,
  getHealthPayload,
  isGeminiConfigured,
  processGeminiRequest,
} from './geminiApi.mjs';

const app = express();
const rootDir = path.dirname(fileURLToPath(import.meta.url));
const isProduction = process.argv.includes('--production') || process.env.NODE_ENV === 'production';
const portValue = Number.parseInt(process.env.PORT ?? '3000', 10);
const port = Number.isInteger(portValue) && portValue > 0 && portValue <= 65_535 ? portValue : 3000;

app.disable('x-powered-by');
if (process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

app.use((_request, response, next) => {
  applySecurityHeaders(response, {includeContentSecurityPolicy: isProduction});
  next();
});

app.use('/api', express.json({limit: MAX_JSON_BODY_BYTES, type: 'application/json'}));

app.get('/api/health', (_request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.json(getHealthPayload());
});

app.post('/api/gemini', async (request, response) => {
  const result = await processGeminiRequest({
    body: request.body,
    origin: request.get('origin'),
    protocol: request.get('x-forwarded-proto') || request.protocol,
    host: request.get('x-forwarded-host') || request.get('host'),
    ip: request.ip || request.socket.remoteAddress,
  });

  for (const [name, value] of Object.entries(result.headers)) {
    response.setHeader(name, value);
  }
  response.status(result.status).json(result.body);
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
  const unsupportedType = error?.type === 'charset.unsupported' || error?.type === 'encoding.unsupported';
  const status = tooLarge ? 413 : invalidJson ? 400 : unsupportedType ? 415 : 500;
  const message = tooLarge
    ? 'A solicitação excede o limite permitido.'
    : invalidJson
      ? 'A solicitação contém JSON inválido.'
      : unsupportedType
        ? 'O formato da solicitação não é suportado.'
        : 'O servidor não conseguiu processar a solicitação.';
  response.status(status).json({error: message});
});

app.listen(port, () => {
  console.log(`Tradutor disponível em http://localhost:${port}`);
  if (!isGeminiConfigured()) {
    console.warn('GEMINI_API_KEY não está configurada; tradução e OCR ficarão indisponíveis.');
  }
});
