import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createLocalJWKSet, jwtVerify } from 'jose';
import { buildHandler } from '../../src/handler.js';
import { httpEvent, memoryLogger } from '../support/events.js';
import { signingSecret } from '../support/keys.js';

const ISSUER = 'https://auth.oficina.test';
const AUDIENCE = 'tech-challenge-oficina-api';

async function environment() {
  const directory = await mkdtemp(join(tmpdir(), 'auth-'));
  const secretsFile = join(directory, 'secrets.json');

  await writeFile(secretsFile, JSON.stringify({
    'local/database/auth': {
      host: 'localhost',
      dbname: 'oficina',
      schema: 'homolog',
      username: 'auth',
      password: 'local',
      sslmode: 'disable',
    },
    'local/auth/signing-key': signingSecret('local-key'),
  }));

  return {
    JWT_ISSUER: ISSUER,
    JWT_AUDIENCE: AUDIENCE,
    DATABASE_SECRET_ID: 'local/database/auth',
    SIGNING_KEY_SECRET_ID: 'local/auth/signing-key',
    SECRETS_FILE: secretsFile,
  };
}

describe('buildHandler', () => {
  it('monta a Function completa a partir do ambiente', async () => {
    const configs = [];
    const handle = buildHandler(await environment(), {
      logger: memoryLogger(),
      createPool: (config) => {
        configs.push(config);

        return {
          on() {},
          async query(_text, values) {
            return { rows: values[0] === '52998224725' ? [{ id: '42', status: 'active' }] : [] };
          },
          async end() {},
        };
      },
    });

    const response = await handle(httpEvent('POST', '/auth', { body: { document: '529.982.247-25' } }));
    const jwks = JSON.parse((await handle(httpEvent('GET', '/.well-known/jwks.json'))).body);
    const rejected = await handle(httpEvent('POST', '/auth', { body: { document: '04.252.011/0001-10' } }));

    assert.equal(response.statusCode, 200);
    const { payload } = await jwtVerify(JSON.parse(response.body).access_token, createLocalJWKSet(jwks), {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    assert.equal(payload.sub, '42');
    assert.equal(rejected.statusCode, 401);
    assert.equal(configs.length, 1);
    assert.equal(configs[0].options, '-c search_path=homolog');
  });

  it('usa o Secrets Manager quando nao ha arquivo local', async () => {
    const { SECRETS_FILE: _file, ...env } = await environment();
    const requested = [];
    const handle = buildHandler(env, {
      logger: memoryLogger(),
      secretsClient: {
        async send(command) {
          requested.push(command.input.SecretId);

          return { SecretString: JSON.stringify(signingSecret('aws-key')) };
        },
      },
    });

    const response = await handle(httpEvent('GET', '/.well-known/jwks.json'));

    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).keys[0].kid, 'aws-key');
    assert.deepEqual(requested, ['local/auth/signing-key']);
  });

  it('falha fechado com 503 quando a configuracao esta incompleta', async () => {
    const logger = memoryLogger();
    const handle = buildHandler({ JWT_ISSUER: ISSUER }, { logger });

    const response = await handle(httpEvent('POST', '/auth', { body: { document: '52998224725' } }));

    assert.equal(response.statusCode, 503);
    assert.equal(response.headers['x-correlation-id'], 'req-123');
    assert.equal(JSON.parse(response.body).error, 'authentication_unavailable');
    assert.equal(logger.entries.length, 1);
    assert.equal(logger.entries[0].message, 'config.invalid');
    assert.ok(logger.entries[0].problems.includes('JWT_AUDIENCE ausente'));
  });
});

describe('handler', () => {
  it('le o ambiente do processo uma vez e falha fechado sem configuracao', async () => {
    const original = process.stdout.write;
    const written = [];
    process.stdout.write = (chunk) => written.push(chunk);

    try {
      const { handler } = await import('../../src/handler.js');
      const first = await handler(httpEvent('GET', '/.well-known/jwks.json'));
      const second = await handler(httpEvent('GET', '/.well-known/jwks.json'));

      assert.equal(first.statusCode, 503);
      assert.equal(second.statusCode, 503);
    } finally {
      process.stdout.write = original;
    }

    assert.equal(written.length, 1);
    assert.equal(JSON.parse(written[0]).message, 'config.invalid');
  });
});
