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
- **Diagnóstico temporário:** `DETRAN_DIAGNOSTICO=1` no Coolify. O código atual inclui um campo `diagnostico` no retorno de etapas de processo com erro; ele contém somente cabeçalhos e trechos curtos, com identificadores e dígitos mascarados. Remover o código e a variável depois de calibrar a classificação.

## Estado em 18/12/2026 (atualizado por Claude)

Commits novos na branch (todos enviados e implantados no Coolify): nova tentativa com token novo quando o Detran recusa o CAPTCHA (processos e pontuação); cassação/suspensão passam a trazer dados do processo, **infrações do processo e andamentos**; pontuação busca as infrações por POST.

- **Causa do erro de pontuação:** o Detran passou a abrir os detalhes por POST do formulário `#formDetalheDaConsulta` (campos ocultos `cpf`, `cnh`, `uf`, `pgu`) para `/gaideweb2/consultaPontuacao/busca/...`. O GET direto cai em "PORTAL ESTÁ EM MANUTENÇÃO". O robô agora faz esse POST de dentro da página de resultado e decodifica na codificação da página (ISO-8859-1).
- **Estrutura dos processos** (cassação e suspensão têm o mesmo layout): painéis "Dados do Processo" (processo, data, situação; na suspensão também prazo, total de multas e pontos; prazos "xx/xx/xxxx" são ignorados), "Infrações do Processo" e "ANDAMENTOS". Os dados ficam dentro de `processos[0]` (`infracoes`, `andamentos`, `prazos`...). A tela `components/cnh-consultation-history.tsx` os exibe.
- **Validado com a ficha 41350** (id real, autorizada): pontuação, cassação e suspensão `positivo` num único job; infrações e andamentos gravados. Cassação = processo cancelado por revisão de ato; suspensão = penalidade cumprida (por isso "processo encontrado" não implica penalidade ativa).
- **Negativo estrutural da pontuação:** tabela oficial "Infrações Pontuáveis" toda em 0 e nenhuma infração listada. Implementado e testado só com dados sintéticos.
- 12 testes do robô e `tsc` do projeto passam. PR #1 (rascunho) com previews da Vercel verdes.

## Pendências

1. **Casos negativos reais** (ainda não vistos): ficha sem processo de cassação, sem processo de suspensão e sem infrações. Definir `DETRAN_PROCESSO_SUSPENSAO_NEGATIVO_TEXT` e `DETRAN_PROCESSO_CASSACAO_NEGATIVO_TEXT` no Coolify com a mensagem oficial (a classificação negativa depende delas; sem elas a resposta sem processo continua `erro`).
2. Remover o diagnóstico temporário (`DETRAN_DIAGNOSTICO=1`, campo `diagnostico` em `types.ts`, `processos.ts`, `pontuacao.ts` e `linksDiag`), rodar build/testes e reimplantar.
3. Trocar na Vercel `DETRAN_RPA_URL=https://robo-detran.cabricop.com.br` e `DETRAN_API_TOKEN`, publicar o Next.js, monitorar; manter a Contabo até confirmar estabilidade e então desativar.
4. Limpar do Supabase as linhas de teste da ficha 41350 (inclui 2 linhas de pontuação com `infracoes_5_anos` vazio, geradas durante a depuração) se o usuário confirmar.
5. Para chamar o robô: `POST /v1/consultas` (Bearer) e `GET /v1/consultas/:job_id`. Redeploy via API do Coolify é `POST /api/v1/deploy?uuid=<app>`.

## Fontes e contrato

- Formulários: `http://multas.detran.rj.gov.br/gaideweb2/acompanhamentoRecursoSuspensao` e `http://multas.detran.rj.gov.br/gaideweb2/acompanhamentoRecursoCassacao`. HTML confirmado: `#cpf`, `#cnh`, `#dataNascimento`, `#dataPrimeiraHabilitacao`, reCAPTCHA v2 e POST para `/busca`; datas em `dd/mm/yyyy`.
- Orientação oficial sobre distinção entre processo e penalidade ativa: https://detran.rj.gov.br/infracoes/suspensao-do-direito-de-dirigir/onde-recorrer-suspensao-cassacao.html
- Roteiro de implantação/reversão: `docs/DETRAN_COOLIFY.md`.
