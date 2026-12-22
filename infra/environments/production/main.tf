data "terraform_remote_state" "shared" {
  backend = "s3"

  config = {
    bucket = var.state_bucket
    key    = "infra-k8s/shared/terraform.tfstate"
    region = var.aws_region
  }
}

data "terraform_remote_state" "edge" {
  backend = "s3"

  config = {
    bucket = var.state_bucket
    key    = "infra-k8s/production/terraform.tfstate"
    region = var.aws_region
  }
}

locals {
  environment = "production"
  shared      = data.terraform_remote_state.shared.outputs
  edge        = data.terraform_remote_state.edge.outputs
}

module "auth_function" {
  source = "../../modules/auth-function"

  name                       = "tc-oficina-${local.environment}"
  environment                = local.environment
  package_dir                = var.package_dir
  subnet_ids                 = local.shared.private_subnet_ids
  security_group_id          = local.shared.lambda_security_group_id
  api_id                     = local.edge.api_id
  api_endpoint               = local.edge.api_endpoint
  api_execution_arn          = local.edge.api_execution_arn
  expected_function_arn      = local.edge.authentication_function_arn
  application_integration_id = local.edge.application_integration_id
  jwt_audience               = local.edge.jwt_audience
}
