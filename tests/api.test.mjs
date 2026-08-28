import assert from 'node:assert/strict';
import test from 'node:test';

delete process.env.GEMINI_API_KEY;

const {default: geminiHandler} = await import('../api/gemini.js');
const {default: healthHandler} = await import('../api/health.js');

test('health function reports configuration without exposing secrets', () => {
  const response = createResponse();
  healthHandler({method: 'GET', headers: {}}, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  const payload = JSON.parse(response.body);
  assert.equal(payload.status, 'ok');
  assert.equal(payload.geminiConfigured, false);
  assert.deepEqual(Object.keys(payload.models).sort(), ['ocr', 'translation']);
});

test('health function rejects unsupported methods', () => {
  const response = createResponse();
  healthHandler({method: 'POST', headers: {}}, response);

  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.get('allow'), 'GET, HEAD');
});

test('Gemini function accepts only JSON requests', async () => {
  const response = createResponse();
  await geminiHandler(createRequest({headers: {'content-type': 'text/plain'}}), response);

  assert.equal(response.statusCode, 415);
  assert.match(JSON.parse(response.body).error, /application\/json/);
});

test('Gemini function rejects oversized bodies before parsing', async () => {
  const response = createResponse();
  await geminiHandler(createRequest({
    headers: {
      'content-type': 'application/json',
      'content-length': '4000001',
    },
  }), response);

  assert.equal(response.statusCode, 413);
});

test('Gemini function rejects a foreign browser origin', async () => {
  const response = createResponse();
  await geminiHandler(createRequest({
    headers: {
      'content-type': 'application/json',
      origin: 'https://malicious.example',
      host: 'translator.example',
      'x-forwarded-proto': 'https',
    },
  }), response);

  assert.equal(response.statusCode, 403);
});

test('Gemini function reaches safe configuration error for its own origin', async () => {
  const response = createResponse();
  await geminiHandler(createRequest({
    headers: {
      'content-type': 'application/json; charset=utf-8',
      origin: 'https://translator.example',
      host: 'translator.example',
      'x-forwarded-proto': 'https',
    },
  }), response);

  assert.equal(response.statusCode, 503);
  assert.match(JSON.parse(response.body).error, /não foi configurada/);
});

function createRequest({headers = {}, body = {action: 'chat', prompt: 'Olá'}} = {}) {
  return {
    method: 'POST',
    headers,
    body,
    socket: {remoteAddress: '127.0.0.1'},
  };
}

function createResponse() {
  return {
    statusCode: 0,
    body: '',
    headers: new Map(),
    setHeader(name, value) {
      this.headers.set(name.toLowerCase(), String(value));
    },
    end(value) {
      this.body = value === undefined ? '' : String(value);
    },
  };
}
