data "aws_caller_identity" "current" {}

data "aws_partition" "current" {}

data "aws_region" "current" {}

locals {
  function_name        = "${var.name}-auth"
  secret_arn_prefix    = "arn:${data.aws_partition.current.partition}:secretsmanager:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:secret:${var.secrets_prefix}/${var.environment}"
  database_secret_name = "${var.secrets_prefix}/${var.environment}/database/auth"
  client_route_key     = "ANY /api/client/{proxy+}"
}

data "archive_file" "package" {
  type        = "zip"
  source_dir  = var.package_dir
  output_path = "${path.root}/.build/${local.function_name}.zip"
}

ephemeral "tls_private_key" "signing" {
  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "aws_secretsmanager_secret" "signing_key" {
  name                    = "${var.secrets_prefix}/${var.environment}/auth/signing-key"
  description             = "Chave RSA de assinatura do JWT do cliente no ambiente ${var.environment}."
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "signing_key" {
  secret_id = aws_secretsmanager_secret.signing_key.id
  secret_string_wo = jsonencode({
    kid                 = "${var.environment}-${var.signing_key_version}"
    private_key         = ephemeral.tls_private_key.signing.private_key_pem_pkcs8
    retired_public_keys = []
  })
  secret_string_wo_version = var.signing_key_version
}

resource "aws_cloudwatch_log_group" "function" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = var.log_retention_days
}

data "aws_iam_policy_document" "trust" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "function" {
  name                 = local.function_name
  description          = "Execucao da Function de autenticacao no ambiente ${var.environment}."
  assume_role_policy   = data.aws_iam_policy_document.trust.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "function" {
  statement {
    sid       = "EscreverLogs"
    effect    = "Allow"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.function.arn}:*"]
  }

  statement {
    sid    = "InterfacesDeRedeNaVpc"
    effect = "Allow"
    actions = [
      "ec2:AssignPrivateIpAddresses",
      "ec2:CreateNetworkInterface",
      "ec2:DeleteNetworkInterface",
      "ec2:DescribeNetworkInterfaces",
      "ec2:DescribeSubnets",
      "ec2:UnassignPrivateIpAddresses",
    ]
    resources = ["*"]
  }

  statement {
    sid     = "LerSegredosDaFunction"
    effect  = "Allow"
    actions = ["secretsmanager:GetSecretValue"]
    resources = [
      aws_secretsmanager_secret.signing_key.arn,
      "${local.secret_arn_prefix}/database/auth-*",
    ]
  }
}

resource "aws_iam_role_policy" "function" {
  name   = "execucao"
  role   = aws_iam_role.function.id
  policy = data.aws_iam_policy_document.function.json
}

resource "aws_lambda_function" "this" {
  function_name    = local.function_name
  description      = "Autenticacao do cliente por CPF ou CNPJ e emissao de JWT RS256."
  role             = aws_iam_role.function.arn
  runtime          = "nodejs22.x"
  handler          = "src/handler.handler"
  architectures    = ["arm64"]
  memory_size      = var.memory_size
  timeout          = 10
  filename         = data.archive_file.package.output_path
  source_code_hash = data.archive_file.package.output_base64sha256

  vpc_config {
    subnet_ids         = var.subnet_ids
    security_group_ids = [var.security_group_id]
  }

  environment {
    variables = {
      JWT_ISSUER                = var.api_endpoint
      JWT_AUDIENCE              = var.jwt_audience
      JWT_TTL_SECONDS           = tostring(var.jwt_ttl_seconds)
      DATABASE_SECRET_ID        = local.database_secret_name
      SIGNING_KEY_SECRET_ID     = aws_secretsmanager_secret.signing_key.name
      SECRETS_CACHE_TTL_SECONDS = "300"
      NODE_EXTRA_CA_CERTS       = "/var/runtime/ca-cert.pem"
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.function.name
  }

  lifecycle {
    precondition {
      condition     = var.expected_function_arn == "arn:${data.aws_partition.current.partition}:lambda:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:function:${local.function_name}"
      error_message = "A borda do ambiente espera outra Function nas rotas de autenticacao."
    }
  }

  depends_on = [aws_iam_role_policy.function, aws_secretsmanager_secret_version.signing_key]
}

resource "aws_lambda_permission" "api_gateway" {
  statement_id  = "InvocacaoPeloHttpApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.this.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${var.api_execution_arn}/*/*"
}

resource "terraform_data" "discovery" {
  triggers_replace = [aws_lambda_function.this.source_code_hash, var.api_endpoint]

  provisioner "local-exec" {
    interpreter = ["bash", "-c"]
    command     = "for attempt in $(seq 1 30); do status=$(curl --silent --output /dev/null --write-out '%%{http_code}' --max-time 15 \"$DISCOVERY_URL\"); [ \"$status\" = 200 ] && exit 0; sleep 5; done; echo \"descoberta OpenID indisponivel: HTTP $status\" >&2; exit 1"

    environment = {
      DISCOVERY_URL = "${var.api_endpoint}/.well-known/openid-configuration"
    }
  }

  depends_on = [aws_lambda_permission.api_gateway]
}

resource "aws_apigatewayv2_authorizer" "customer" {
  api_id           = var.api_id
  name             = "customer-jwt"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    issuer   = var.api_endpoint
    audience = [var.jwt_audience]
  }

  depends_on = [terraform_data.discovery]
}

resource "aws_apigatewayv2_route" "client" {
  api_id             = var.api_id
  route_key          = local.client_route_key
  target             = "integrations/${var.application_integration_id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.customer.id
}
