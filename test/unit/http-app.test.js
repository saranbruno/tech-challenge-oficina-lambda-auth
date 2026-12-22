import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AuthenticationUnavailable, InvalidCredentials } from '../../src/application/errors.js';
import { createHttpApp } from '../../src/interface/http-app.js';
import { httpEvent, memoryLogger } from '../support/events.js';

const ISSUER = 'https://auth.oficina.test';
const JWKS = { keys: [{ kty: 'RSA', kid: 'k', use: 'sig', alg: 'RS256', n: 'n', e: 'AQAB' }] };

function app(outcome, jwks = async () => JWKS) {
  const logger = memoryLogger();
  const calls = [];
  const handle = createHttpApp({
    authenticate: async (document) => {
      calls.push(document);

      if (outcome instanceof Error) {
        throw outcome;
      }

      return outcome;
    },
    tokens: { jwks },
    issuer: ISSUER,
    logger,
  });

  return { handle, logger, calls };
}

const SUCCESS = {
  customerId: '42',
  document: { type: 'cpf', value: '52998224725' },
  accessToken: 'header.payload.signature',
  expiresIn: 900,
};

describe('POST /auth', () => {
  it('devolve o token e registra o documento mascarado', async () => {
    const { handle, logger, calls } = app(SUCCESS);

    const response = await handle(httpEvent('POST', '/auth', { body: { document: '529.982.247-25' } }));

    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), {
      access_token: 'header.payload.signature',
      token_type: 'Bearer',
      expires_in: 900,
    });
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['content-type'], 'application/json');
    assert.equal(response.headers['x-correlation-id'], 'req-123');
    assert.deepEqual(calls, ['529.982.247-25']);
    assert.deepEqual(logger.entries, [{
      level: 'info',
      message: 'auth.succeeded',
      correlation_id: 'req-123',
      customer_id: '42',
      document_type: 'cpf',
      document_masked: '*********25',
    }]);
  });

  it('aceita corpo em base64', async () => {
    const { handle, calls } = app(SUCCESS);
    const body = Buffer.from(JSON.stringify({ document: '52998224725' })).toString('base64');

    const response = await handle(httpEvent('POST', '/auth', { body, isBase64Encoded: true }));

    assert.equal(response.statusCode, 200);
    assert.deepEqual(calls, ['52998224725']);
  });

  it('responde igual para documento invalido, cliente inexistente e cliente inativo', async () => {
    const responses = [];
    const logs = [];
    const document = { type: 'cpf', value: '52998224725' };

    for (const error of [
      new InvalidCredentials('invalid_document'),
      new InvalidCredentials('customer_not_found', document),
      new InvalidCredentials('customer_inactive', document),
    ]) {
      const { handle, logger } = app(error);
      responses.push(await handle(httpEvent('POST', '/auth', { body: { document: '529.982.247-25' } })));
      logs.push(...logger.entries);
    }

    for (const response of responses) {
      assert.equal(response.statusCode, 401);
      assert.deepEqual(response.headers, responses[0].headers);
      assert.equal(response.body, responses[0].body);
    }

    assert.deepEqual(JSON.parse(responses[0].body), {
      error: 'invalid_credentials',
      message: 'Documento invalido ou cliente sem acesso.',
    });
    assert.deepEqual(logs.map((entry) => entry.reason), ['invalid_document', 'customer_not_found', 'customer_inactive']);
    assert.equal(logs[0].document_masked, undefined);
    assert.equal(logs[1].document_masked, '*********25');

    const serialized = JSON.stringify(logs);
    assert.ok(!serialized.includes('52998224725'));
    assert.ok(!serialized.includes('529.982.247-25'));
  });

  for (const [label, body] of [
    ['sem corpo', undefined],
    ['JSON invalido', '{"document":'],
    ['JSON nulo', 'null'],
    ['documento numerico', { document: 52998224725 }],
    ['sem documento', { cpf: '52998224725' }],
    ['corpo grande', { document: '5'.repeat(2000) }],
  ]) {
    it(`recusa requisicao ${label} com 400 sem chamar o caso de uso`, async () => {
      const { handle, calls, logger } = app(SUCCESS);

      const response = await handle(httpEvent('POST', '/auth', { body }));

      assert.equal(response.statusCode, 400);
      assert.equal(JSON.parse(response.body).error, 'invalid_request');
      assert.deepEqual(calls, []);
      assert.deepEqual(logger.entries.map((entry) => entry.message), ['auth.bad_request']);
    });
  }

  it('responde 503 quando o banco ou os segredos estao indisponiveis', async () => {
    const cause = Object.assign(new Error('connect ETIMEDOUT 10.0.0.1:5432'), { code: 'ETIMEDOUT' });
    const { handle, logger } = app(new AuthenticationUnavailable('Falha ao consultar o banco.', { cause }));

    const response = await handle(httpEvent('POST', '/auth', { body: { document: '52998224725' } }));

    assert.equal(response.statusCode, 503);
    assert.deepEqual(JSON.parse(response.body), {
      error: 'authentication_unavailable',
      message: 'Autenticacao temporariamente indisponivel.',
    });
    assert.deepEqual(logger.entries, [{
      level: 'error',
      message: 'auth.unavailable',
      correlation_id: 'req-123',
      route: '/auth',
      error: 'AuthenticationUnavailable',
      error_message: 'Falha ao consultar o banco.',
      cause: 'Error',
      cause_code: 'ETIMEDOUT',
    }]);
  });

  it('responde 500 sem detalhes em erro inesperado', async () => {
    const { handle, logger } = app(new TypeError('52998224725 quebrou'));

    const response = await handle(httpEvent('POST', '/auth', { body: { document: '52998224725' } }));

    assert.equal(response.statusCode, 500);
    assert.deepEqual(JSON.parse(response.body), { error: 'internal_error', message: 'Erro interno.' });
    assert.equal(logger.entries[0].message, 'auth.failed');
    assert.equal(logger.entries[0].error, 'TypeError');
    assert.ok(!JSON.stringify(logger.entries).includes('52998224725'));
  });
});

describe('rotas publicas', () => {
  it('publica o JWKS com cache', async () => {
    const { handle } = app(SUCCESS);

    const response = await handle(httpEvent('GET', '/.well-known/jwks.json'));

    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), JWKS);
    assert.equal(response.headers['cache-control'], 'public, max-age=300');
  });

  it('responde 503 quando a chave nao pode ser lida', async () => {
    const { handle } = app(SUCCESS, async () => {
      throw new AuthenticationUnavailable('Falha ao ler o segredo.');
    });

    const response = await handle(httpEvent('GET', '/.well-known/jwks.json'));

    assert.equal(response.statusCode, 503);
  });

  it('publica a descoberta OpenID usada pelo JWT Authorizer', async () => {
    const { handle } = app(SUCCESS);

    const response = await handle(httpEvent('GET', '/.well-known/openid-configuration'));

    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), {
      issuer: ISSUER,
      jwks_uri: `${ISSUER}/.well-known/jwks.json`,
      response_types_supported: ['token'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
    });
  });

  it('responde 404 para rota desconhecida e 405 para metodo errado', async () => {
    const { handle } = app(SUCCESS);

    const missing = await handle(httpEvent('GET', '/outra'));
    const wrongMethod = await handle(httpEvent('GET', '/auth'));

    assert.equal(missing.statusCode, 404);
    assert.equal(wrongMethod.statusCode, 405);
    assert.equal(wrongMethod.headers.allow, 'POST');
  });

  it('gera correlation id quando o evento nao traz requestId', async () => {
    const { handle } = app(SUCCESS);

    const response = await handle({ rawPath: '/.well-known/jwks.json', requestContext: { http: { method: 'GET' } } });

    assert.match(response.headers['x-correlation-id'], /^[0-9a-f-]{36}$/);
  });
});
