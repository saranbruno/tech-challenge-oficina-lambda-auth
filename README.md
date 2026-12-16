# tech-challenge-oficina-lambda-auth

Function Serverless de autenticação do Sistema Integrado de Atendimento e Execução de Serviços da oficina mecânica. Faz parte da Fase 3 do Tech Challenge (Grupo 55, Bruno da Silva Saran).

## Propósito

Autenticar o cliente da oficina pelo documento (CPF ou CNPJ) e emitir o token usado nas APIs protegidas da aplicação:

1. validar o CPF ou CNPJ informado, incluindo os dígitos verificadores;
2. consultar no banco de dados gerenciado se o cliente existe e se o status dele é `active`;
3. gerar e devolver um JWT RS256 válido para as rotas protegidas do cliente;
4. publicar a chave pública em JWKS para validação no API Gateway e na aplicação.

Documento inválido, cliente inexistente e cliente inativo recebem a mesma resposta genérica, para evitar enumeração.

## Tecnologias

- Node.js 22 em AWS Lambda;
- `pg` para PostgreSQL (Amazon RDS) e `jose` para JWT/JWKS;
- AWS Secrets Manager para a chave privada e as credenciais somente leitura;
- AWS API Gateway HTTP API, com as rotas `POST /auth` e `GET /.well-known/jwks.json`;
- Terraform para provisionamento;
- GitHub Actions com OIDC para CI/CD.

## Branches e ambientes

| Branch | Ambiente | Deploy |
| --- | --- | --- |
| `staging` | homologação | automático a cada push |
| `main` | produção | automático após merge do Pull Request |

`staging` é a branch de trabalho e recebe os commits diretamente; `main` é protegida e recebe alterações somente por Pull Request de `staging`. Nenhuma das duas aceita force push ou deleção.

## Repositórios relacionados

| Repositório | Responsabilidade |
| --- | --- |
| `saranbruno/Tech-Challenge-Oficina` | Aplicação principal executando em Kubernetes e documentação arquitetural consolidada |
| `saranbruno/tech-challenge-oficina-lambda-auth` (este) | Function Serverless de autenticação |
| `saranbruno/tech-challenge-oficina-infra-k8s` | Infraestrutura Kubernetes, rede, API Gateway e observabilidade (Terraform) |
| `saranbruno/tech-challenge-oficina-infra-db` | Infraestrutura do banco de dados gerenciado (Terraform) |

## Situação

Repositório criado no Dia 1 da Fase 3. O código e os testes da Function entram no Dia 7. O deploy automático, as instruções de execução e o diagrama da arquitetura deste repositório entram no Dia 10.
