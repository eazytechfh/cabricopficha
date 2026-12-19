# Handoff para Claude — robô Detran/Coolify

Atualizado em 18/12/2026. Este documento registra o estado observado, sem segredos nem dados pessoais completos.

## Código e revisão

- Branch: `feat/detran-coolify-rpa`; commits recentes enviados e implantados (ver `git log`).
- PR em rascunho: https://github.com/eazytechfh/cabricopficha/pull/1 (base `dev`).
- Robô: `integrations/automacoes-detran/`. O serviço tem Docker/Chromium, healthcheck, Bearer token, fila de jobs, três etapas independentes e gravação no Supabase.
- Next.js: `app/api/detran/route.ts`, `app/api/detran/jobs/[id]/route.ts`, `components/ficha-form.tsx` e `components/cnh-consultation-history.tsx`. O botão inicia um job e consulta o andamento; o histórico exibe acompanhamento de processo separado de penalidade ativa.
- Migração: `supabase/2026-12-18-add-detran-process-history.sql`. Foi **aplicada** ao Supabase de produção via `https://supabase.cabricop.com.br/pg/query`. Verificado: RLS ativo, `anon` sem leitura, `service_role` com inserção/leitura, colunas de penalidade ativa agora aceitam `null`.
- Verificações locais: `npx tsc --noEmit --incremental false` no projeto; `npm run build` e `npm test` no robô (9 testes sintéticos) passaram antes do último commit.

## Infraestrutura implantada

- Coolify: projeto `g7moqvywa4m4zw081eqtld9x`, ambiente `kch8m4lg2yq0a88ncmq0y7o8`, aplicação `pafmfhpodstecbcbekv9vrth` (`robo-detran`). Repositório Git público, branch acima, build pack `dockercompose`, diretório base `/integrations/automacoes-detran`, Compose `/docker-compose.yml`, auto deploy desligado.
- Domínio definitivo: `https://robo-detran.cabricop.com.br`. DNS A aponta para `179.197.228.4`. O domínio temporário `robo-detran.179.197.228.4.sslip.io` foi substituído.
- Implantação do commit `c04426f`: UUID `jyajaf9ml31hqpr4zt6ow5ft`, terminou com status `finished`. Na última leitura, a aplicação ainda mostrava `running:starting` após a troca de contêiner; consultar novamente até `running:healthy`.
- Antes dessa implantação, o serviço estava `running:healthy`, `/health` respondeu 200 por HTTPS com certificado válido, chamada sem Bearer respondeu 401 e chamada autenticada incompleta respondeu 400.
- Variáveis de serviço já configuradas no Coolify: `DETRAN_API_TOKEN`, `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TWOCAPTCHA_API_KEY`. Os valores não devem ser impressos. Cópias locais necessárias estão na `.env.local` ignorada pelo Git. A chave 2Captcha foi verificada como válida e com saldo positivo (sem registrar saldo/valor).

## Estado em 18/12/2026 (atualizado por Claude)

Commits novos na branch (todos enviados e implantados no Coolify): nova tentativa com token novo quando o Detran recusa o CAPTCHA (processos e pontuação); cassação/suspensão passam a trazer dados do processo, **infrações do processo e andamentos**; pontuação busca as infrações por POST.

- **Causa do erro de pontuação:** o Detran passou a abrir os detalhes por POST do formulário `#formDetalheDaConsulta` (campos ocultos `cpf`, `cnh`, `uf`, `pgu`) para `/gaideweb2/consultaPontuacao/busca/...`. O GET direto cai em "PORTAL ESTÁ EM MANUTENÇÃO". O robô agora faz esse POST de dentro da página de resultado e decodifica na codificação da página (ISO-8859-1).
- **Estrutura dos processos** (cassação e suspensão têm o mesmo layout): painéis "Dados do Processo" (processo, data, situação; na suspensão também prazo, total de multas e pontos; prazos "xx/xx/xxxx" são ignorados), "Infrações do Processo" e "ANDAMENTOS". Os dados ficam dentro de `processos[0]` (`infracoes`, `andamentos`, `prazos`...). A tela `components/cnh-consultation-history.tsx` os exibe.
- **Validado com a ficha 41350** (id real, autorizada): pontuação, cassação e suspensão `positivo` num único job; infrações e andamentos gravados. Cassação = processo cancelado por revisão de ato; suspensão = penalidade cumprida (por isso "processo encontrado" não implica penalidade ativa).
- **Negativo estrutural da pontuação:** tabela oficial "Infrações Pontuáveis" toda em 0 e nenhuma infração listada. Implementado e testado só com dados sintéticos.
- 12 testes do robô e `tsc` do projeto passam. PR #1 (rascunho) com previews da Vercel verdes.

## Negativos calibrados e produção (18/12/2026)

- **Cassação sem processo:** alerta oficial "PROCESSO INEXISTENTE" → `negativo` (6 de 6 fichas testadas).
- **Suspensão sem processo:** o portal responde "Ocorreu um erro ao tentar listar processos de suspensão". Ele se repete de forma determinística para a mesma pessoa (3 de 3 reconferidas), enquanto outras pessoas recebem o resultado normal. O robô só classifica como `negativo` se a mensagem se repetir numa 2ª tentativa com token novo (`LISTAGEM_FALHOU` → confirmação); falha única continua `erro`.
- **Pontuação negativa:** resumo oficial "Infrações Pontuáveis (últimos 5 anos)" com 0 autos e 0 pontos e nenhuma infração pontuável julgada. Infrações não pontuáveis continuam gravadas em `infracoes_5_anos`.
- Validado em lote com fichas reais (6 do banco + 41350): positivos e negativos corretos para as três etapas. Linhas de teste usam `consultor_id = 'calibracao'` (e a ficha 41350).
- Diagnóstico temporário **removido** do código e do compose. `DETRAN_DIAGNOSTICO` ainda existe no Coolify (o token da API não tem permissão de apagar), mas é ignorada: remover pelo painel.
- **Produção:** PR #1 mergeado na `main` (`140396d`); Vercel (`painel.cabricop.com.br`) usa `DETRAN_RPA_URL`/`DETRAN_API_TOKEN` do robô novo; rotas `/api/detran*` exigem sessão (401 sem login). A Contabo segue ativa como reversão (promover o deploy anterior na Vercel).

## Verificação da Fase 1 (19/12/2026) — fatos observados

- Servidor: `https://robo-detran.cabricop.com.br/health` 200; POST sem Bearer 401; Bearer com corpo vazio 400; HTTP puro redireciona (302) para HTTPS.
- Job real (ficha 41350, autorizada, rodado contra o servidor implantado, consultor `validacao-fase1`): pontuação, cassação e suspensão `positivo` em ~517 s. Gravação conferida no Supabase: cassação 1 processo/2 infrações/3 andamentos; suspensão 1/4/11; `possui_*_ativa` = null. Gravado = apresentado.
- **Defeito achado:** o CRM acompanhava o job por só 270 s (90 × 3 s) e desistia antes de o job terminar (~9 min). Corrigido em `lib/detran-job.ts` (janela de 21 min, tolera falhas de rede momentâneas), usado pela aba Consulta Detran e pela ficha.
- **Regra de suspensão revista:** teste com identidade sintética (CPF válido fictício, inexistente no Detran) recebeu cassação `negativo` ("PROCESSO INEXISTENTE") e suspensão `negativo` pela regra antiga (erro de listagem repetido 2×), pontuação `erro RESULTADO_FALHOU`. Ou seja, a mesma mensagem aparece para quem nem existe na base: não prova "sem processo de suspensão". Agora o padrão é `erro` / `LISTAGEM_FALHOU_REPETIDA`; `DETRAN_SUSPENSAO_LISTAGEM_FALHOU_COMO_NEGATIVO=true` restaura o comportamento antigo (inferência assumida). Linhas sintéticas apagadas do banco.
- Cassação `negativo` significa "PROCESSO INEXISTENTE para estes dados"; dados incorretos também produzem isso.
- Persistência: falha de gravação agora aparece (`persistencia: "falhou"`, job `erro`) e o CRM avisa que o resultado não foi gravado. Etapas com erro geram aviso (não mais "sucesso" genérico). Jobs travados são encerrados em `JOB_TIMEOUT_MINUTES` (20).
- Limites de extração: 30 infrações, 60 andamentos, 160 caracteres por valor. Passam a sinalizar `truncado: true` (aviso na UI). Não afeta os dados da Fase 1 nos casos vistos (4 infrações, 11 andamentos).
- **Implantado (20/12/2026, commit `50126a6`, branch `feat/fase1-detran-rpa`; o Coolify foi apontado para essa branch — estava em `main`).** Ainda não mesclado na `main`.
- **Etapas em paralelo:** job real da ficha 41350 caiu de ~517 s para ~163 s (3 positivos, `persistencia: ok`).
- **Segundo plano:** o robô roda os jobs independentemente da página; `GET /v1/consultas` lista os ativos (CPF mascarado, sem dados pessoais) e o CRM mostra o painel "Consultas em andamento" na aba Consulta Detran (`components/detran-jobs-ativos.tsx`, rota `/api/detran/jobs`), que some quando não há nenhuma e atualiza o histórico ao terminar. Limite: a fila é em memória; reiniciar o contêiner perde jobs em andamento.
- **Negativo com identidade não confirmada:** se a pontuação falha (`erro`), negativos de cassação/suspensão recebem `aviso: IDENTIDADE_NAO_CONFIRMADA` (gravado em `erro_codigo` da linha negativa; a UI explica). Limite: a pontuação não valida a data de nascimento (com data errada ela deu `positivo`), então esse aviso não cobre toda entrada incorreta.
- **Erro real na cassação:** ficha 41350 com data de nascimento errada → cassação `erro` (`CAPTCHA_REJEITADO` após 3 tentativas; o portal não devolveu mensagem de "dados inválidos" reconhecível) e suspensão `erro` (`LISTAGEM_FALHOU_REPETIDA`). Nunca virou negativo. Linhas de teste apagadas.
- Fluxo pelo CRM logado (botão → job → histórico) **não** foi exercitado no navegador: exige sessão.

## Pendências

1. Testar o botão no CRM logado (fluxo Next.js → robô → histórico), após publicar estas mudanças. Não foi possível sem login.
2. Apagar `DETRAN_DIAGNOSTICO` (2 entradas) no painel do Coolify: não é usada pelo código, mas o token da API não tem permissão `delete` (403). Depois do merge na `main`, apontar o app do Coolify de volta para `main`.
3. Monitorar as primeiras consultas e, estável, desativar a Contabo.
4. Limpar linhas de teste do Supabase (`consultor_id = 'calibracao'` e ficha 41350), se desejado.

## Fontes e contrato

- Formulários: `http://multas.detran.rj.gov.br/gaideweb2/acompanhamentoRecursoSuspensao` e `http://multas.detran.rj.gov.br/gaideweb2/acompanhamentoRecursoCassacao`. HTML confirmado: `#cpf`, `#cnh`, `#dataNascimento`, `#dataPrimeiraHabilitacao`, reCAPTCHA v2 e POST para `/busca`; datas em `dd/mm/yyyy`.
- Orientação oficial sobre distinção entre processo e penalidade ativa: https://detran.rj.gov.br/infracoes/suspensao-do-direito-de-dirigir/onde-recorrer-suspensao-cassacao.html
- Roteiro de implantação/reversão: `docs/DETRAN_COOLIFY.md`.
