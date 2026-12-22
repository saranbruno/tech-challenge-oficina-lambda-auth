# tech-challenge-oficina-lambda-auth

Function Serverless de autenticação do Sistema Integrado de Atendimento e Execução de Serviços da oficina mecânica. Faz parte da Fase 3 do Tech Challenge (Grupo 55, Bruno da Silva Saran).

## Propósito

Autenticar o cliente da oficina pelo documento (CPF ou CNPJ) e emitir o token usado nas rotas protegidas da aplicação:

1. validar o CPF ou CNPJ informado, incluindo os dígitos verificadores;
2. consultar no banco gerenciado se o cliente existe e se o status dele é `active`;
3. gerar e devolver um JWT RS256 aceito pelas rotas `/api/client/*` da aplicação;
4. publicar a chave pública em JWKS e o documento de descoberta OpenID, usados pelo JWT Authorizer do API Gateway e pela aplicação.

Documento inválido, cliente inexistente e cliente inativo recebem a mesma resposta, para evitar enumeração de clientes.

## Tecnologias

- Node.js 22 (ESM) no runtime `nodejs22.x` do AWS Lambda;
- `pg` para o PostgreSQL (Amazon RDS) e `jose` para JWT e JWKS;
- `@aws-sdk/client-secrets-manager` para ler as credenciais do banco e a chave de assinatura;
- testes com o executor nativo `node:test` e cobertura nativa do Node.js; lint com ESLint;
- Docker para testes e execução local com o emulador do runtime Lambda.

## Estrutura

| Caminho | Responsabilidade |
| --- | --- |
| `src/domain/document.js` | Normalização e validação de CPF e CNPJ, máscara do documento para logs |
| `src/application/authenticate-customer.js` | Caso de uso: valida o documento, consulta o cliente, exige `active` e emite o token |
| `src/application/errors.js` | `InvalidCredentials` (resposta genérica) e `AuthenticationUnavailable` (falha de dependência) |
| `src/infrastructure/` | Secrets Manager com cache, pool PostgreSQL reaproveitado, repositório de clientes, chaves de assinatura, emissão do JWT e logger JSON |
| `src/interface/http-app.js` | Rotas HTTP (payload 2.0 do HTTP API), respostas e logs por requisição |
| `src/handler.js` | Ponto de entrada da Lambda (`src/handler.handler`) e composição das dependências |
| `test/unit/`, `test/integration/` | Testes unitários e de integração com PostgreSQL |

```mermaid
sequenceDiagram
    actor Cliente
    participant Function as Function de autenticação
    participant SM as Secrets Manager
    participant DB as PostgreSQL (role somente leitura)

    Cliente->>Function: POST /auth {"document": "..."}
    Function->>Function: validar CPF ou CNPJ
    alt documento inválido
        Function-->>Cliente: 401 invalid_credentials
    else documento válido
        Function->>SM: credenciais do banco e chave de assinatura (cache de 5 min)
        Function->>DB: SELECT id, status FROM customers WHERE document = $1
        alt cliente inexistente ou inativo
            Function-->>Cliente: 401 invalid_credentials
        else cliente ativo
            Function->>Function: assinar JWT RS256 (kid da chave ativa)
            Function-->>Cliente: 200 access_token
        end
    end
```

## Contrato HTTP

| Rota | Uso | Respostas |
| --- | --- | --- |
| `POST /auth` | Autentica o cliente pelo documento | `200`, `400 invalid_request`, `401 invalid_credentials`, `503 authentication_unavailable` |
| `GET /.well-known/jwks.json` | Chaves públicas de assinatura | `200` com `cache-control: public, max-age=300`, `503` |
| `GET /.well-known/openid-configuration` | Descoberta OpenID: `issuer` e `jwks_uri`, consultada pelo JWT Authorizer do HTTP API | `200` |

Requisição de autenticação (o documento aceita dígitos, pontos, hífen, barra e espaços, até 20 caracteres):

```json
{ "document": "529.982.247-25" }
```

Sucesso:

```json
{ "access_token": "<JWT>", "token_type": "Bearer", "expires_in": 900 }
```

Documento inválido, cliente inexistente ou inativo (corpo e cabeçalhos idênticos nos três casos):

```json
{ "error": "invalid_credentials", "message": "Documento invalido ou cliente sem acesso." }
```

Corpo ausente, JSON inválido, campo `document` ausente ou não textual e corpo acima de 1 KiB recebem `400 invalid_request`. Falha no Secrets Manager, na chave de assinatura, no banco ou configuração incompleta recebem `503 authentication_unavailable`, sem detalhes. Toda resposta tem `x-correlation-id` com o `requestId` do API Gateway e `cache-control: no-store`, exceto as rotas públicas de chaves.

### Token emitido

| Campo | Valor |
| --- | --- |
| Cabeçalho | `alg: RS256`, `kid` da chave ativa, `typ: JWT` |
| `iss` | `JWT_ISSUER`, a URL do API Gateway do ambiente |
| `aud` | `JWT_AUDIENCE` |
| `sub` | `id` do cliente, em texto |
| `iat`, `exp` | emissão e expiração (`JWT_TTL_SECONDS`, padrão 900 s) |
| `jti` | UUID aleatório por emissão |

A aplicação valida esse token com a mesma regra (Dia 6): RS256 fixo, `kid` obrigatório e presente no JWKS, `iss`, `aud`, `exp` obrigatório e `sub` numérico, e revalida a cada requisição que o cliente existe e está ativo.

## Configuração

| Variável | Obrigatória | Padrão | Uso |
| --- | --- | --- | --- |
| `JWT_ISSUER` | sim | - | Emissor do token; URL `https` sem barra final (`http` só em `localhost`) |
| `JWT_AUDIENCE` | sim | - | Audiência do token, igual à configurada no Authorizer e na aplicação |
| `JWT_TTL_SECONDS` | não | `900` | Validade do token, entre 60 e 3600 |
| `DATABASE_SECRET_ID` | sim | - | Segredo `tc-oficina/<ambiente>/database/auth` criado pelo `infra-db` |
| `SIGNING_KEY_SECRET_ID` | sim | - | Segredo com a chave privada de assinatura |
| `SECRETS_CACHE_TTL_SECONDS` | não | `300` | Cache dos segredos no ambiente de execução da Lambda |
| `SECRETS_FILE` | não | - | Somente no ambiente local: arquivo JSON com os segredos, em vez do Secrets Manager |
| `NODE_EXTRA_CA_CERTS` | na AWS | - | `/var/runtime/ca-cert.pem`, para o Node.js 22 confiar na cadeia de certificados do RDS |

Configuração incompleta não derruba a Function: ela registra `config.invalid` com os problemas e responde `503` a todas as rotas.

### Segredos

Segredo do banco, no formato gravado pelo `infra-db` (a Function usa `host`, `port`, `dbname`, `schema`, `username`, `password` e `sslmode`):

```json
{ "engine": "postgres", "host": "...", "port": 5432, "dbname": "oficina", "schema": "homolog", "username": "tc_oficina_auth_homolog", "password": "...", "sslmode": "verify-full" }
```

Somente `verify-full` (TLS com verificação do certificado e do nome do host) e `disable` (ambiente local) são aceitos. O `schema` vira `search_path` da conexão. A role do ambiente só tem `SELECT` e `default_transaction_read_only`.

Segredo da chave de assinatura (RSA com pelo menos 2048 bits, PEM PKCS#8):

```json
{ "kid": "2026-12-22", "private_key": "-----BEGIN PRIVATE KEY-----...", "retired_public_keys": [{ "kid": "2026-11-01", "public_key": "-----BEGIN PUBLIC KEY-----..." }] }
```

Para rotacionar a chave, grava-se a nova chave privada com um `kid` novo e a chave pública anterior em `retired_public_keys`; o JWKS publica as duas até os tokens antigos expirarem. A criação do segredo e da chave na AWS faz parte do deploy (Dia 10).

### Conexão e cache

O pool do PostgreSQL tem uma conexão (`max: 1`), fica no escopo do módulo e é reaproveitado entre invocações do mesmo ambiente de execução, com timeout de conexão de 3 s e de consulta de 2 s. Os segredos ficam em cache por `SECRETS_CACHE_TTL_SECONDS`; se o banco recusar a credencial (`28P01`, `28000` ou `3D000`), o segredo é invalidado e relido na invocação seguinte, e o pool é recriado.

## Logs

Uma linha JSON por evento em stdout (CloudWatch Logs na AWS), com `timestamp`, `level`, `service: tc-oficina-auth`, `message` e `correlation_id`:

| Evento | Campos adicionais |
| --- | --- |
| `auth.succeeded` | `customer_id`, `document_type`, `document_masked` |
| `auth.rejected` | `reason` (`invalid_document`, `customer_not_found` ou `customer_inactive`) e, quando o documento é válido, `document_type` e `document_masked` |
| `auth.bad_request` | - |
| `auth.unavailable`, `auth.failed` | `route`, `error`, `error_message` (somente das falhas da própria Function), `cause`, `cause_code` |
| `config.invalid` | `problems` |

O documento aparece apenas mascarado (`*********25`). O token, a senha do banco e a chave nunca são registrados, e mensagens de erros inesperados não são copiadas para o log.

## Execução local

Pré-requisitos: Node.js 22 e Docker.

```bash
npm ci
npm run lint
npm test
```

Testes de integração com PostgreSQL 18.4 e cobertura (mínimo de 80% de linhas, ramos e funções):

```bash
docker run -d --rm --name lambda-auth-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=oficina -p 55432:5432 postgres:18.4
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/oficina npm run test:coverage
docker stop lambda-auth-pg
```

Sem `TEST_DATABASE_URL`, os testes de integração são ignorados. O mesmo conjunto roda em contêiner:

```bash
docker compose run --rm test
```

Function local no emulador do runtime Lambda (`public.ecr.aws/lambda/nodejs:22`), com PostgreSQL e três clientes fictícios (`scripts/local-database.sql`):

```bash
npm run local:secrets
docker compose up -d --build function
curl -s -X POST http://127.0.0.1:9000/2015-03-31/functions/function/invocations \
  -d '{"rawPath":"/auth","requestContext":{"requestId":"local-1","http":{"method":"POST"}},"body":"{\"document\":\"529.982.247-25\"}"}'
docker compose down -v
```

`npm run local:secrets` gera uma chave RSA descartável em `.local/secrets.json`, ignorado pelo Git.

## CI

`.github/workflows/ci.yml` roda em Pull Requests para `main` e `staging` e em push na `staging`:

- `npm ci`, ESLint, testes unitários e de integração com PostgreSQL 18.4 como service container e cobertura mínima de 80%;
- `npm audit --audit-level=low`;
- build das imagens Docker de teste e de execução.

O deploy na AWS entra no Dia 10.

## Branches e ambientes

| Branch | Ambiente | Deploy |
| --- | --- | --- |
| `staging` | homologação | automático a cada push (Dia 10) |
| `main` | produção | automático após merge do Pull Request (Dia 10) |

`staging` é a branch de trabalho e recebe os commits diretamente; `main` é protegida e recebe alterações somente por Pull Request de `staging`. Nenhuma das duas aceita force push ou deleção.

## Repositórios relacionados

| Repositório | Responsabilidade |
| --- | --- |
| `saranbruno/Tech-Challenge-Oficina` | Aplicação principal executando em Kubernetes e documentação arquitetural consolidada (RFC-005 da estratégia de autenticação) |
| `saranbruno/tech-challenge-oficina-lambda-auth` (este) | Function Serverless de autenticação |
| `saranbruno/tech-challenge-oficina-infra-k8s` | Infraestrutura Kubernetes, rede, API Gateway e observabilidade (Terraform) |
| `saranbruno/tech-challenge-oficina-infra-db` | Infraestrutura do banco de dados gerenciado (Terraform) |

## Situação

Repositório criado no Dia 1 da Fase 3. Código, testes, Dockerfile e CI da Function implementados no Dia 7 (2026-12-22). O deploy automático na AWS, a chave de assinatura no Secrets Manager e o fluxo ponta a ponta pelo API Gateway entram no Dia 10.
