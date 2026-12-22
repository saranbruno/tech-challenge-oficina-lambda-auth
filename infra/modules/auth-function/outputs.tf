output "function_name" {
  description = "Nome da Function."
  value       = aws_lambda_function.this.function_name
}

output "function_arn" {
  description = "ARN da Function."
  value       = aws_lambda_function.this.arn
}

output "log_group_name" {
  description = "Log group da Function."
  value       = aws_cloudwatch_log_group.function.name
}

output "signing_key_secret_name" {
  description = "Segredo da chave de assinatura."
  value       = aws_secretsmanager_secret.signing_key.name
}

output "authorizer_id" {
  description = "JWT Authorizer das rotas do cliente."
  value       = aws_apigatewayv2_authorizer.customer.id
}

output "client_route_key" {
  description = "Rota protegida do cliente."
  value       = aws_apigatewayv2_route.client.route_key
}
