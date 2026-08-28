import {Buffer} from 'node:buffer';

import {
  MAX_JSON_BODY_BYTES,
  applySecurityHeaders,
  processGeminiRequest,
} from '../geminiApi.mjs';

export default async function handler(request, response) {
  applySecurityHeaders(response);

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    sendJson(response, 405, {error: 'Método não permitido.'});
    return;
  }

  const contentType = getHeader(request, 'content-type');
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    sendJson(response, 415, {error: 'Envie a solicitação como application/json.'});
    return;
  }

  let body;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    const status = error instanceof RequestBodyError ? error.status : 400;
    const message = error instanceof RequestBodyError
      ? error.message
      : 'A solicitação contém JSON inválido.';
    sendJson(response, status, {error: message});
    return;
  }

  const result = await processGeminiRequest({
    body,
    origin: getHeader(request, 'origin'),
    protocol: getHeader(request, 'x-forwarded-proto') || 'https',
    host: getHeader(request, 'x-forwarded-host') || getHeader(request, 'host'),
    ip: getHeader(request, 'x-forwarded-for').split(',')[0].trim() || request.socket?.remoteAddress,
  });

  for (const [name, value] of Object.entries(result.headers)) {
    response.setHeader(name, value);
  }
  sendJson(response, result.status, result.body);
}

async function readJsonBody(request) {
  const declaredLength = Number.parseInt(getHeader(request, 'content-length'), 10);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BODY_BYTES) {
    throw new RequestBodyError(413, 'A solicitação excede o limite permitido.');
  }

  if (request.body !== undefined && request.body !== null) {
    if (typeof request.body === 'object' && !Buffer.isBuffer(request.body) && !(request.body instanceof Uint8Array)) {
      const serialized = JSON.stringify(request.body);
      if (Buffer.byteLength(serialized, 'utf8') > MAX_JSON_BODY_BYTES) {
        throw new RequestBodyError(413, 'A solicitação excede o limite permitido.');
      }
      return request.body;
    }
    return parseJsonBytes(request.body);
  }

  const chunks = [];
  let receivedBytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    receivedBytes += buffer.length;
    if (receivedBytes > MAX_JSON_BODY_BYTES) {
      throw new RequestBodyError(413, 'A solicitação excede o limite permitido.');
    }
    chunks.push(buffer);
  }
  return parseJsonBytes(Buffer.concat(chunks));
}

function parseJsonBytes(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
  if (buffer.length > MAX_JSON_BODY_BYTES) {
    throw new RequestBodyError(413, 'A solicitação excede o limite permitido.');
  }
  if (buffer.length === 0) {
    throw new RequestBodyError(400, 'A solicitação contém JSON inválido.');
  }
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch {
    throw new RequestBodyError(400, 'A solicitação contém JSON inválido.');
  }
}

function getHeader(request, name) {
  if (typeof request.headers?.get === 'function') {
    return request.headers.get(name) ?? '';
  }
  const value = request.headers?.[name];
  return Array.isArray(value) ? value[0] ?? '' : String(value ?? '');
}

function sendJson(response, status, body) {
  response.statusCode = status;
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(body));
}

class RequestBodyError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
