output "function_name" {
  description = "Nome da Function."
  value       = module.auth_function.function_name
}

output "function_arn" {
  description = "ARN da Function."
  value       = module.auth_function.function_arn
}

output "log_group_name" {
  description = "Log group da Function."
  value       = module.auth_function.log_group_name
}

output "signing_key_secret_name" {
  description = "Segredo da chave de assinatura."
  value       = module.auth_function.signing_key_secret_name
}

output "authorizer_id" {
  description = "JWT Authorizer das rotas do cliente."
  value       = module.auth_function.authorizer_id
}

output "api_endpoint" {
  description = "URL do HTTP API, emissora do JWT."
  value       = local.edge.api_endpoint
}

output "jwks_url" {
  description = "JWKS publicado pela Function."
  value       = "${local.edge.api_endpoint}/.well-known/jwks.json"
}

output "jwt_audience" {
  description = "Audiencia do JWT."
  value       = local.edge.jwt_audience
}
