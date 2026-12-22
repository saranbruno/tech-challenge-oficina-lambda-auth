CREATE TABLE IF NOT EXISTS customers (
  id bigserial PRIMARY KEY,
  name varchar(255) NOT NULL,
  document varchar(14) NOT NULL UNIQUE,
  document_type varchar(4) NOT NULL CHECK (document_type IN ('cpf', 'cnpj')),
  status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamp NULL,
  updated_at timestamp NULL
);

INSERT INTO customers (name, document, document_type, status) VALUES
  ('Cliente local ativo', '52998224725', 'cpf', 'active'),
  ('Empresa local ativa', '04252011000110', 'cnpj', 'active'),
  ('Cliente local inativo', '11144477735', 'cpf', 'inactive')
ON CONFLICT (document) DO NOTHING;
