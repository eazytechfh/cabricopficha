# automacoes-detran (RPA)

Servico Node/Puppeteer (Chromium) para consultas Detran-RJ. Deploy via Coolify (Docker Compose ou Dockerfile); segredos so no painel. Veja `.env.example`.

## API (Bearer `DETRAN_API_TOKEN`, exceto /health)
- `GET /health` -> `{status, fila, ativos}`
- `POST /v1/consultas` `{cpf, cnh, data_nascimento, data_primeira_cnh, uf, eh_pgu, consultor_id}` -> `202 {job_id}` (400 dados invalidos, 429 fila cheia)
- `GET /v1/consultas` -> `{ativos:[{job_id,status,created_at,consultor_id,rotulo(CPF mascarado),etapas}]}` (em_fila/em_andamento)
- `GET /v1/consultas/:job_id` -> `{job_id, status: em_fila|em_andamento|concluido|erro, etapas:{pontuacao,cassacao,suspensao}, created_at, updated_at}`
  - etapa: `{status: pendente|em_andamento|concluida, resultado: positivo|negativo|erro, encontrado: true|false|null, processos?, erro_codigo?}`; `persistencia?: ok|falhou` no job
  - `erro` => `encontrado: null`. Erro nunca vira negativo. CPF/CNH nunca sao retornados nem logados.

## Persistencia
- `historico_consultas_cnh`: pontuacao. `possui_suspensao_ativa`/`possui_cassacao_ativa` ficam nulas enquanto a situacao da penalidade nao for confirmada separadamente.
- `historico_processos_cnh` (nova): `cpf_condutor, cnh_condutor, consultor_id, tipo (cassacao|suspensao), resultado (positivo|negativo|erro), processos jsonb, erro_codigo, created_at`.

## Cassacao / suspensao (`src/processos.ts`)
Adaptadores independentes (cada um solve seu proprio reCAPTCHA via 2captcha):
- `http://multas.detran.rj.gov.br/gaideweb2/acompanhamentoRecursoSuspensao` e `.../acompanhamentoRecursoCassacao`
- Confirmado no HTML oficial: POST de pagina inteira para `<url>/busca`; campos `#cpf`, `#cnh`, `#dataNascimento`, `#dataPrimeiraHabilitacao` (dd/mm/yyyy), reCAPTCHA sitekey `6LdbMaYUAAAAAKDuamVtV8-MfAqzU9bbvoZMiJOv`, botao `button[name=nameConsultar]`. Nao ha campo UF.
- Classificacao conservadora (`classificarResposta`, funcao pura testada com dados sinteticos):
  - **positivo**: tabela com coluna "Processo" e linha com identificador numerico. Extrai so `numero_processo, situacao, fase, instancia, data` (max 20 linhas, 120 chars/valor; CPF/CNH/datas informados sao mascarados).
  - **negativo**: somente se o texto oficial configurado (`DETRAN_PROCESSO_SUSPENSAO_NEGATIVO_TEXT` / `DETRAN_PROCESSO_CASSACAO_NEGATIVO_TEXT`) aparecer e nao houver processos.
  - **erro**: qualquer outro caso (`CAPTCHA_REJEITADO`, `LISTAGEM_FALHOU_REPETIDA`, `TIMEOUT_JOB`, `DADOS_REJEITADOS`, `RESPOSTA_CONFLITANTE`, `RESPOSTA_NAO_RECONHECIDA`, `RESPOSTA_NAO_CLASSIFICAVEL`, `DATA_INVALIDA`, `CAPTCHA_NAO_CONFIGURADO`, `TIMEOUT`, `DETRAN_INDISPONIVEL`, `ERRO_INESPERADO`). Erro nunca vira negativo.
- Nenhuma pagina/HTML e salvo ou logado; so o snapshot limitado e os campos acima.
- Acompanhamento de processo nao informa penalidade ativa: `possui_suspensao_ativa`/`possui_cassacao_ativa` continuam `null`.

## Estado verificado (19/12/2026)
- Estrutura real da resposta ja observada em consultas reais: paineis "Dados do Processo", "Infracoes do Processo" e "ANDAMENTOS"; cassacao sem processo = alerta oficial "PROCESSO INEXISTENTE".
- **Suspensao sem processo**: o portal responde "Ocorreu um erro ao tentar listar processos de suspensao". Isso NAO e prova de ausencia de processo (mesma mensagem pode ocorrer por indisponibilidade/dados nao localizados). Apos 2 tentativas com token novo a etapa fica `erro` / `LISTAGEM_FALHOU_REPETIDA`. So vira `negativo` com opt-in `DETRAN_SUSPENSAO_LISTAGEM_FALHOU_COMO_NEGATIVO=true` (inferencia assumida pela operacao).
- Limites de extracao: ate 30 infracoes e 60 andamentos por processo, 160 caracteres por valor. Se houver mais itens, o processo recebe `truncado: true` (a UI avisa).
- Jobs: as 3 etapas rodam em paralelo (~3 min no total, dominado pelo 2Captcha; antes ~9 min em sequencia). Se a pontuacao falhar, negativos de cassacao/suspensao levam `aviso: IDENTIDADE_NAO_CONFIRMADA`. `JOB_TIMEOUT_MINUTES` (20) encerra jobs travados com `TIMEOUT_JOB`. Fila em memoria: reiniciar o contêiner perde jobs em andamento.
- `GET /v1/consultas/:id` traz `persistencia: "ok"|"falhou"`; falha de gravacao => `status: "erro"`, nunca "concluido".
- Pontuacao negativa: tabela oficial "Infracoes Pontuaveis" zerada e nenhuma infracao pontuavel (ou `DETRAN_PONTUACAO_NEGATIVO_TEXT`).

## Testes
`npm test` (classificacao com snapshots sinteticos) e `npm run build`.
