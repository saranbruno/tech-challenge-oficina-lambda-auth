variable "aws_region" {
  description = "Regiao AWS do stack."
  type        = string
  default     = "us-east-2"
}

variable "state_bucket" {
  description = "Bucket do state remoto, usado para ler as saidas dos stacks do infra-k8s."
  type        = string
}

variable "package_dir" {
  description = "Diretorio gerado por npm run package."
  type        = string
  default     = "../../../dist/function"
}
