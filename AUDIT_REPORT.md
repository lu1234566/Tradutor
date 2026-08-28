# Relatório de auditoria técnica

Data: 28 de agosto de 2026  
Escopo: código-fonte, integração Gemini, dependências, persistência, importação de documentos, tradução em blocos, exportação, UX, acessibilidade, build, execução e deployment Vercel.

## Resumo executivo

A versão auditada expunha `GEMINI_API_KEY` no bundle do navegador, possuía 28 vulnerabilidades de produção (`npm audit`: 1 crítica, 11 altas, 10 moderadas e 6 baixas) e alterava o significado do texto traduzido por meio de substituições globais. Havia ainda perda potencial de dados, IDs inválidos ao duplicar entradas, um modal que podia quebrar em runtime, estado obsoleto no gerenciador de projetos e importações pesadas no carregamento inicial.

As falhas reproduzíveis foram corrigidas. A chave foi movida para o servidor, o SDK vulnerável foi removido, as dependências foram atualizadas, a persistência ganhou migração e recuperação, e os fluxos de edição/importação/exportação foram reestruturados. O resultado final passa pela checagem TypeScript estrita, por 19 testes automatizados, pelo build de produção e por `npm audit` sem vulnerabilidades conhecidas.

## Achados e correções

| Severidade | Achado | Correção aplicada | Estado |
| --- | --- | --- | --- |
| Crítica | Chave Gemini definida pelo Vite e recuperável no JavaScript público | Núcleo de API server-side; Express local/runtime Node e funções Vercel em `/api`; SDK removido do cliente | Corrigido |
| Crítica | Pós-processamento trocava significado, gênero e termos técnicos (`necropsia`, `boxeador`, `chocada` etc.) | Remoção completa das regex; preferências válidas viraram orientação contextual do prompt | Corrigido |
| Alta | Prompt impunha suspense brasileiro e narradora feminina a todos os idiomas e gêneros | Prompt multilíngue baseado nas opções reais; preservação explícita de fatos, gênero, voz e ambiguidade | Corrigido |
| Alta | 28 vulnerabilidades de produção, incluindo cadeia do SDK Gemini, PDF/DOCX e exportação | Atualização/remoção de pacotes e overrides pontuais; auditoria final zerada | Corrigido |
| Alta | Duplicação passava `id: undefined` depois do ID gerado | Campos invariantes não aceitam sobrescrita; duplicata recebe novo UUID; teste de regressão | Corrigido |
| Alta | JSON corrompido ou quota do `localStorage` derrubava a aplicação | Parsing defensivo, backup do estado corrompido e erros de gravação compreensíveis | Corrigido |
| Alta | Projetos e entradas eram gravados separadamente, permitindo contagens e timestamps inconsistentes | Estado único versionado, operações atômicas e contagens recalculadas | Corrigido |
| Alta | Tradução anterior era apagada antes da chamada; falha causava perda visual | Resultado anterior permanece até haver nova resposta válida; falhas parciais são marcadas | Corrigido |
| Alta | Modal de confirmação exigia `viewPrefs`, mas o `App` não passava a propriedade | Tipos React instalados, TypeScript estrito e propriedade fornecida | Corrigido |
| Alta | O primeiro preview Vercel publicava apenas `dist/`; `/api/health` retornava `404` e o proxy Express não fazia parte do deployment Vite | Funções nativas em `api/`, configuração de duração/cabeçalhos e limite de payload compatível com a plataforma | Corrigido |
| Média | Idioma inicial `pt-BR` não correspondia aos valores dos `<option>` | Códigos canônicos e migração dos rótulos antigos | Corrigido |
| Média | Resultado não era editável apesar do campo `manuallyEdited` | Editor de tradução habilitado e alteração manual persistida/exportada | Corrigido |
| Média | Tradução, chat e título tinham salvamento semiautomático inconsistente com “alterações não salvas” | Modelo único de salvamento explícito com todos os campos | Corrigido |
| Média | Falhas de um bloco sumiam do texto final | Marcador explícito no local do bloco e alerta para impedir publicação acidental | Corrigido |
| Média | PDF validava páginas tarde, destruía quebras de linha e usava fallback CDN | Limite verificado ao abrir, `hasEOL` preservado e worker local versionado | Corrigido |
| Média | Upload acionava configuração automaticamente e também por botão | Remoção dos temporizadores; apenas confirmação explícita avança | Corrigido |
| Média | Faixas de páginas aceitavam `NaN`, inversão e valores fora do documento | Clamp e validação em UI e serviço | Corrigido |
| Média | DOCX/PDF/PDF.js eram carregados no bundle inicial | Imports dinâmicos e modal de exportação lazy | Corrigido |
| Média | Exportação ignorava chat em DOCX/PDF e comparativo PDF usava uma única linha gigante | Chat incluído em todos os formatos; PDF comparativo paginado por parágrafos | Corrigido |
| Média | Gerenciador usava seleção obsoleta após criar/excluir e tinha controles sem ação | Sincronização determinística, exportação de projeto e duplicação funcionais | Corrigido |
| Média | Endpoint público não tinha limites básicos | Validação de origem/payload, limite JSON de 4 MB, rate limit, timeout, retries e cabeçalhos de segurança | Corrigido |
| Baixa | Labels não estavam associados; diálogos não tinham semântica/escape; botão genérico podia submeter formulário | IDs/labels, papéis ARIA, Escape, foco inicial e `type="button"` padrão | Corrigido |
| Baixa | Fontes Google eram requisitadas em duplicidade | Remoção da dependência externa e uso de fontes do sistema | Corrigido |
| Baixa | Links vazios e rodapé duplicado | Rodapé único, sem links fictícios, com aviso de processamento de dados | Corrigido |

## Verificações finais

| Verificação | Resultado |
| --- | --- |
| TypeScript estrito (`tsc --noEmit`) | Aprovado, zero erros |
| Testes (`node --import tsx --test`) | 19 aprovados, 0 falhas |
| Build Vite de produção | Aprovado |
| `npm audit` completo | 0 vulnerabilidades conhecidas |
| `npm audit --omit=dev` | 0 vulnerabilidades conhecidas |
| Bundle de entrada | Maior arquivo inicial: 194,45 kB; código principal: 146,64 kB |
| Chave no código cliente | Nenhuma referência a `GEMINI_API_KEY` em `src/` ou no bundle |
| Smoke test HTTP local (desenvolvimento/produção) | Página e health check `200`; chave ausente `503`; origem indevida `403`; JSON inválido `400`; API desconhecida `404`; CSP presente em produção |
| Preview Vercel | `READY`; página e health check `200`; 2 funções Node; chave ausente `503`; origem indevida `403`; CSP presente; nenhum erro/fatal no runtime |

Antes da correção, o arquivo JavaScript principal tinha 2.314,09 kB (680,66 kB gzip). Depois da separação, as bibliotecas de documento/exportação são baixadas somente quando usadas; o conjunto inicial foi dividido em módulos menores, cujo maior arquivo tem 194,45 kB.

## Riscos residuais e limites honestos

- Não foi feita uma chamada real à Gemini durante os testes porque nenhuma chave foi incluída na auditoria. O contrato HTTP e o parsing foram validados localmente; faça um smoke test com uma chave própria no ambiente de implantação.
- O ambiente de auditoria não permitiu baixar o Chrome usado pelo `agent-browser` (certificado de rede não reconhecido). A renderização React, o build e os endpoints foram verificados, mas a inspeção visual automatizada deve ser repetida em CI ou em uma máquina com navegador disponível.
- O rate limit é por processo. Em múltiplas instâncias, use Redis ou serviço equivalente e autenticação por usuário.
- `localStorage` não é criptografado, tem quota limitada e pertence ao perfil do navegador. Não o trate como backup permanente de manuscritos.
- OCR generativo e extração de layout complexo (colunas, notas marginais, tabelas) exigem revisão humana.
- O comparativo alinha parágrafos pela posição. Traduções que dividem ou unem parágrafos podem precisar de ajuste editorial.
- Os modelos padrão podem ser trocados pelo operador via ambiente; valide custos, disponibilidade regional e política de dados da conta Gemini utilizada.

## Referências de segurança da integração

- [Google — segurança de chaves da Gemini API](https://ai.google.dev/gemini-api/docs/api-key)
- [Google AI Studio — aplicações full-stack](https://ai.google.dev/gemini-api/docs/aistudio-fullstack)
- [Google — modelos Gemini](https://ai.google.dev/gemini-api/docs/models)
- [Vercel — funções em projetos Vite](https://vercel.com/docs/frameworks/frontend/vite)
- [Vercel — limites de funções](https://vercel.com/docs/functions/limitations)
