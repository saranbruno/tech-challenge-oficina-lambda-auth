import { performance } from 'node:perf_hooks';

const endpoint = required('API_ENDPOINT').replace(/\/+$/, '');
const adminPassword = required('ADMIN_PASSWORD');
const adminEmail = process.env.ADMIN_EMAIL || 'dev@email.com';
const audience = process.env.JWT_AUDIENCE || 'tech-challenge-oficina-api';

const documents = {
  cpf: '90000000175',
  cnpj: '90000001000129',
  inactive: '90000000256',
  unknown: '90000000337',
  invalid: '90000000176',
};

const results = [];

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variavel ${name} obrigatoria.`);
  }
  return value;
}

function masked(document) {
  return `${'*'.repeat(document.length - 2)}${document.slice(-2)}`;
}

function check(description, condition, detail = '') {
  results.push({ description, ok: Boolean(condition) });
  console.log(`${condition ? 'ok  ' : 'FALHA'} ${description}${detail ? ` (${detail})` : ''}`);
  if (!condition) {
    process.exitCode = 1;
  }
}

async function request(method, path, { body, token, headers = {} } = {}) {
  const started = performance.now();
  const response = await fetch(`${endpoint}${path}`, {
    method,
    headers: {
      accept: 'application/json',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text, elapsed: performance.now() - started };
}

function decodePart(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

async function findAll(path, predicate, token) {
  for (let page = 1; page <= 50; page += 1) {
    const response = await request('GET', `${path}?per_page=100&page=${page}`, { token });
    if (response.status !== 200) {
      throw new Error(`GET ${path} retornou ${response.status}.`);
    }
    const found = response.json.data.find(predicate);
    if (found) {
      return found;
    }
    if (response.json.data.length < 100) {
      return null;
    }
  }
  return null;
}

async function ensureCustomer(token, name, document, status) {
  let customer = await findAll('/api/admin/customers', (item) => item.document === document, token);
  if (!customer) {
    const created = await request('POST', '/api/admin/customers', { token, body: { name, document } });
    if (created.status !== 201) {
      throw new Error(`Criacao do cliente ${masked(document)} retornou ${created.status}.`);
    }
    customer = created.json.data;
  }
  if (customer.status !== status) {
    const updated = await request('PUT', `/api/admin/customers/${customer.id}`, { token, body: { name, document, status } });
    if (updated.status !== 200) {
      throw new Error(`Atualizacao do cliente ${masked(document)} retornou ${updated.status}.`);
    }
    customer = updated.json.data;
  }
  return customer;
}

async function ensureService(token) {
  const name = 'Diagnostico de smoke';
  const existing = await findAll('/api/admin/services', (item) => item.name === name, token);
  if (existing) {
    return existing;
  }
  const created = await request('POST', '/api/admin/services', { token, body: { name, unit_price: 10000 } });
  if (created.status !== 201) {
    throw new Error(`Criacao do servico retornou ${created.status}.`);
  }
  return created.json.data;
}

async function ensureVehicle(token, customerId) {
  const plate = 'SMK1A23';
  const existing = await findAll('/api/admin/vehicles', (item) => item.license_plate === plate, token);
  if (existing) {
    return existing;
  }
  const created = await request('POST', '/api/admin/vehicles', {
    token,
    body: { customer_id: customerId, license_plate: plate, brand: 'Smoke', model: 'Teste', year: 2024 },
  });
  if (created.status !== 201) {
    throw new Error(`Criacao do veiculo retornou ${created.status}.`);
  }
  return created.json.data;
}

async function authenticate(document) {
  return request('POST', '/auth', { body: { document } });
}

async function main() {
  const discovery = await request('GET', '/.well-known/openid-configuration');
  check('descoberta OpenID publicada', discovery.status === 200 && discovery.json?.issuer === endpoint && discovery.json?.jwks_uri === `${endpoint}/.well-known/jwks.json`, `HTTP ${discovery.status}`);

  const jwks = await request('GET', '/.well-known/jwks.json');
  const kids = (jwks.json?.keys ?? []).filter((key) => key.alg === 'RS256' && key.kty === 'RSA').map((key) => key.kid);
  check('JWKS com chave RS256', jwks.status === 200 && kids.length > 0, `HTTP ${jwks.status}, ${kids.length} chave(s)`);

  const login = await request('POST', '/api/admin/auth/login', { body: { email: adminEmail, password: adminPassword } });
  check('login administrativo', login.status === 200, `HTTP ${login.status}`);
  if (login.status !== 200) {
    return;
  }
  const adminToken = login.json.access_token;

  const cpfCustomer = await ensureCustomer(adminToken, 'Cliente Smoke CPF', documents.cpf, 'active');
  const cnpjCustomer = await ensureCustomer(adminToken, 'Cliente Smoke CNPJ', documents.cnpj, 'active');
  await ensureCustomer(adminToken, 'Cliente Smoke Inativo', documents.inactive, 'inactive');
  const service = await ensureService(adminToken);
  const vehicle = await ensureVehicle(adminToken, cpfCustomer.id);
  const order = await request('POST', '/api/admin/service-orders', {
    token: adminToken,
    body: { customer_document: documents.cpf, vehicle_id: vehicle.id, services: [{ service_id: service.id, quantity: 1 }], inventory_items: [] },
  });
  check('OS de teste aberta para o cliente CPF', order.status === 201, `HTTP ${order.status}`);
  const orderId = order.json?.data?.id;

  const latencies = [];
  const cpfAuth = await authenticate(documents.cpf);
  latencies.push(cpfAuth.elapsed);
  check('CPF ativo recebe token', cpfAuth.status === 200 && cpfAuth.json?.token_type === 'Bearer', `HTTP ${cpfAuth.status}`);
  const cpfToken = cpfAuth.json?.access_token ?? '';
  const [headerPart, payloadPart, signaturePart] = cpfToken.split('.');
  if (payloadPart) {
    const header = decodePart(headerPart);
    const payload = decodePart(payloadPart);
    check('token com iss, aud, sub e kid esperados', header.alg === 'RS256' && kids.includes(header.kid) && payload.iss === endpoint && payload.aud === audience && payload.sub === String(cpfCustomer.id), `exp em ${payload.exp - payload.iat}s`);
  }

  const cnpjAuth = await authenticate(documents.cnpj);
  latencies.push(cnpjAuth.elapsed);
  check('CNPJ ativo recebe token', cnpjAuth.status === 200, `HTTP ${cnpjAuth.status}`);
  const cnpjToken = cnpjAuth.json?.access_token ?? '';
  const cnpjPayload = cnpjToken ? decodePart(cnpjToken.split('.')[1]) : {};
  check('token do CNPJ identifica o cliente CNPJ', cnpjPayload.sub === String(cnpjCustomer.id));

  const rejected = [];
  for (const [label, document] of [['inativo', documents.inactive], ['inexistente', documents.unknown], ['invalido', documents.invalid]]) {
    const response = await authenticate(document);
    latencies.push(response.elapsed);
    rejected.push(response);
    check(`documento ${label} recusado com 401`, response.status === 401, `HTTP ${response.status}`);
  }
  check('recusas com corpo identico', rejected.every((response) => response.text === rejected[0].text), rejected[0].json?.error?.code ?? '');

  const malformed = await request('POST', '/auth', { body: '{"document":' });
  check('corpo malformado recusado com 400', malformed.status === 400, `HTTP ${malformed.status}`);

  const clientPath = `/api/client/service-orders/${orderId}`;
  const withoutToken = await request('GET', clientPath);
  check('rota do cliente sem token recusada pelo Gateway com 401', withoutToken.status === 401, `HTTP ${withoutToken.status}`);

  const tampered = `${headerPart}.${payloadPart}.${signaturePart?.slice(0, -4)}AAAA`;
  const withTampered = await request('GET', clientPath, { token: tampered });
  check('token adulterado recusado com 401', withTampered.status === 401, `HTTP ${withTampered.status}`);

  const owner = await request('GET', clientPath, { token: cpfToken });
  check('dono da OS consulta pela rota protegida', owner.status === 200 && owner.json?.data?.id === orderId, `HTTP ${owner.status}`);

  const status = await request('GET', `${clientPath}/status`, { token: cpfToken });
  check('dono da OS consulta o status', status.status === 200, `HTTP ${status.status}`);

  const foreign = await request('GET', clientPath, { token: cnpjToken });
  check('outro cliente nao acessa a OS', foreign.status === 404 || foreign.status === 403, `HTTP ${foreign.status}`);

  for (let index = 0; index < 5; index += 1) {
    latencies.push((await authenticate(documents.cpf)).elapsed);
  }
  const warm = latencies.slice(1).sort((left, right) => left - right);
  const percentile = (values, ratio) => values[Math.min(values.length - 1, Math.ceil(values.length * ratio) - 1)];
  console.log(JSON.stringify({
    endpoint,
    customer_documents: Object.fromEntries(Object.entries(documents).map(([key, value]) => [key, masked(value)])),
    service_order_id: orderId,
    auth_latency_ms: {
      first: Math.round(latencies[0]),
      p50: Math.round(percentile(warm, 0.5)),
      p95: Math.round(percentile(warm, 0.95)),
      samples: latencies.length,
    },
    checks: { total: results.length, failed: results.filter((result) => !result.ok).length },
  }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
