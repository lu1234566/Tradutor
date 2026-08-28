# Tradutor Literário Contextual

Aplicação React para tradução literária com Gemini, edição do resultado, chat editorial, projetos locais, importação de PDF/DOCX/TXT/Markdown e exportação para TXT, DOCX e PDF.

A integração com Gemini passa por código server-side: Express na execução local/Node e funções nativas no deployment Vercel. A chave da API nunca é incorporada ao JavaScript entregue ao navegador.

## Requisitos

- Node.js 24 LTS (o deployment Vercel do projeto já usa a linha 24)
- Uma chave da [Gemini API](https://ai.google.dev/gemini-api/docs/api-key)

## Executar localmente

```bash
npm ci
cp .env.example .env
```

Preencha `GEMINI_API_KEY` no arquivo `.env` e inicie:

```bash
npm run dev
```

Abra `http://localhost:3000`. O processo único inicia o servidor Express e conecta o Vite como middleware durante o desenvolvimento.

## Produção

```bash
npm run build
npm start
```

O servidor entrega os arquivos de `dist/` e expõe `/api/gemini` na mesma origem. Esta aplicação precisa de um runtime Node; publicar apenas a pasta estática desativa tradução, chat e OCR.

### Vercel

O repositório inclui funções nativas em `api/gemini.js` e `api/health.js`, além dos cabeçalhos de segurança em `vercel.json`. A integração Git da Vercel pode continuar usando o preset Vite: o frontend é publicado de `dist/` e os arquivos de `api/` viram funções Node separadas.

Cadastre `GEMINI_API_KEY` nas variáveis de ambiente de Preview e Production antes de testar ou promover uma implantação. Não use prefixo `VITE_`, pois variáveis com esse prefixo podem ser incorporadas ao cliente.

Variáveis disponíveis:

| Variável | Obrigatória | Uso |
| --- | --- | --- |
| `GEMINI_API_KEY` | Sim | Credencial usada somente pelo servidor |
| `GEMINI_MODEL` | Não | Modelo de tradução/chat; padrão `gemini-3.7-flash` |
| `GEMINI_OCR_MODEL` | Não | Modelo de OCR; padrão `gemini-3.5-flash-lite` |
| `ALLOWED_ORIGINS` | Não | Origens adicionais, separadas por vírgula |
| `PORT` | Não | Porta HTTP; padrão `3000` |
| `TRUST_PROXY` | Não | Use `true` somente atrás de um proxy reverso confiável |

## Comandos de qualidade

```bash
npm run typecheck
npm test
npm run build
npm run check
npm audit
```

Os testes cobrem renderização-base do aplicativo, adaptadores HTTP local/serverless, parsing seguro da resposta, ausência das antigas substituições destrutivas, segmentação sem perda, escopos de página, migração/recuperação do armazenamento, IDs de duplicatas e exportação.

## Dados e segurança

- Projetos e preferências ficam no `localStorage` do navegador e não são sincronizados.
- Texto enviado para tradução ou chat e imagens de páginas enviadas para OCR são processados pela Gemini API configurada pelo operador.
- A API valida origem, tipo e tamanho da solicitação, aplica timeout, tentativas limitadas e rate limit em memória. O corpo JSON fica abaixo do limite de 4,5 MB das Vercel Functions.
- Em implantação com várias instâncias, substitua o rate limit em memória por um armazenamento compartilhado e adicione autenticação/quota por usuário antes de tornar o serviço público.
- Não registre textos ou chaves. Logs do servidor contêm apenas mensagens técnicas resumidas.
- Tradução e OCR generativos podem errar; revise o resultado antes de publicar.

Limites atuais: arquivo de até 20 MB, PDF de até 150 páginas, texto extraído de até 500.000 caracteres e OCR automático nas primeiras 10 páginas sem texto selecionável.

## Auditoria

O diagnóstico, as correções e os riscos residuais estão documentados em [`AUDIT_REPORT.md`](./AUDIT_REPORT.md).
