import assert from "node:assert/strict";
import test from "node:test";
import {renderToStaticMarkup} from "react-dom/server";
import App from "../src/App";

test("a aplicação renderiza conteúdo significativo sem depender de uma chave no cliente", () => {
  const html = renderToStaticMarkup(<App />);
  assert.match(html, /Tradutor Literário/);
  assert.match(html, /Tradução Literária Contextual/);
  assert.match(html, /Texto Original/);
  assert.doesNotMatch(html, /GEMINI_API_KEY/);
});
