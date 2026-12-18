# Implantação do robô Detran no Coolify

## Preparação

1. Aplique `supabase/2026-12-18-add-detran-process-history.sql` no projeto Supabase usado pela aplicação.
2. Crie no Coolify uma aplicação Docker Compose a partir do repositório Git, com diretório base `integrations/automacoes-detran` e arquivo `docker-compose.yml`. O `build: .` precisa desse diretório como contexto. Publique apenas a porta interna `8080` pelo proxy HTTPS do Coolify.
3. Defina no Coolify `DETRAN_API_TOKEN`, `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e `TWOCAPTCHA_API_KEY`. Gere um token aleatório exclusivo para a API. Não coloque os valores no repositório.
4. Configure o domínio HTTPS do serviço e verifique `GET /health`. Chamadas a `/v1/consultas` sem Bearer devem responder `401`.

## Virada e reversão

1. Teste uma consulta autorizada no novo serviço, verifique o andamento e confira o registro no Supabase. Teste respostas positivas, negativas e falhas para cada rotina com dados autorizados.
2. Configure `DETRAN_RPA_URL` com a URL HTTPS do robô e `DETRAN_API_TOKEN` com o mesmo token no ambiente da aplicação Next.js. Publique o Next.js após a migração do banco e a validação do robô.
3. Monitore os primeiros resultados e os logs do serviço, que não devem conter CPF, CNH ou datas completas.
4. Para reverter, restaure a versão anterior da aplicação e suas variáveis antigas enquanto o serviço anterior ainda estiver ativo. Não desative o serviço antigo antes da validação da consulta de pontuação no novo servidor.

O acompanhamento de processo de cassação ou suspensão não informa, por si só, se há penalidade ativa. Os indicadores de penalidade ficam desconhecidos até haver confirmação específica.
