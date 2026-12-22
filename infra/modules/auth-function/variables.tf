variable "name" {
  description = "Prefixo dos recursos do ambiente, igual ao do HTTP API."
  type        = string
}

variable "environment" {
  description = "Ambiente, igual ao schema do banco e ao namespace da aplicacao."
  type        = string
}

variable "secrets_prefix" {
  description = "Prefixo dos segredos do projeto no Secrets Manager."
  type        = string
  default     = "tc-oficina"
}

variable "package_dir" {
  description = "Diretorio com o codigo e as dependencias de producao da Function, gerado por npm run package."
  type        = string
}

variable "subnet_ids" {
  description = "Subnets privadas da Function."
  type        = list(string)
}

variable "security_group_id" {
  description = "Security Group da Function, com saida apenas para o RDS e para o endpoint do Secrets Manager."
  type        = string
}

variable "api_id" {
  description = "HTTP API do ambiente."
  type        = string
}

variable "api_endpoint" {
  description = "URL publica do HTTP API, emissora do JWT."
  type        = string
}

variable "api_execution_arn" {
  description = "ARN de execucao do HTTP API."
  type        = string
}

variable "expected_function_arn" {
  description = "ARN da Function esperado pelas rotas de autenticacao da borda."
  type        = string
}

variable "application_integration_id" {
  description = "Integracao da aplicacao no EKS, alvo da rota protegida do cliente."
  type        = string
}

variable "jwt_audience" {
  description = "Audiencia do JWT do cliente."
  type        = string
}

variable "jwt_ttl_seconds" {
  description = "Validade do JWT em segundos."
  type        = number
  default     = 900
}

variable "signing_key_version" {
  description = "Versao da chave RSA de assinatura; incremente para rotacionar."
  type        = number
  default     = 1
}

variable "memory_size" {
  description = "Memoria da Function em MB."
  type        = number
  default     = 256
}

variable "log_retention_days" {
  description = "Retencao dos logs da Function."
  type        = number
  default     = 7
}
