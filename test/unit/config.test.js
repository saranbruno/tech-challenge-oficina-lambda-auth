import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { InvalidConfiguration, loadConfig } from '../../src/config.js';

const ENV = {
  JWT_ISSUER: 'https://abc123.execute-api.us-east-2.amazonaws.com',
  JWT_AUDIENCE: 'tech-challenge-oficina-api',
  DATABASE_SECRET_ID: 'tc-oficina/homolog/database/auth',
  SIGNING_KEY_SECRET_ID: 'tc-oficina/homolog/auth/signing-key',
};

describe('loadConfig', () => {
  it('le a configuracao com os padroes', () => {
    assert.deepEqual(loadConfig(ENV), {
      issuer: ENV.JWT_ISSUER,
      audience: ENV.JWT_AUDIENCE,
      tokenTtlSeconds: 900,
      databaseSecretId: ENV.DATABASE_SECRET_ID,
      signingKeySecretId: ENV.SIGNING_KEY_SECRET_ID,
      secretsCacheTtlSeconds: 300,
      secretsFile: null,
    });
  });

  it('aceita valores explicitos e emissor http somente em localhost', () => {
    const config = loadConfig({
      ...ENV,
      JWT_ISSUER: 'http://localhost:9000',
      JWT_TTL_SECONDS: '600',
      SECRETS_CACHE_TTL_SECONDS: '0',
      SECRETS_FILE: '/tmp/secrets.json',
    });

    assert.equal(config.issuer, 'http://localhost:9000');
    assert.equal(config.tokenTtlSeconds, 600);
    assert.equal(config.secretsCacheTtlSeconds, 0);
    assert.equal(config.secretsFile, '/tmp/secrets.json');
  });

  it('lista todos os problemas de uma vez', () => {
    assert.throws(() => loadConfig({ JWT_TTL_SECONDS: '30' }), (error) => {
      assert.ok(error instanceof InvalidConfiguration);
      assert.deepEqual(error.problems, [
        'JWT_ISSUER ausente',
        'JWT_AUDIENCE ausente',
        'JWT_TTL_SECONDS fora do intervalo 60-3600',
        'DATABASE_SECRET_ID ausente',
        'SIGNING_KEY_SECRET_ID ausente',
      ]);

      return true;
    });
  });

  for (const issuer of [
    'http://auth.oficina.test',
    'https://auth.oficina.test/',
    'https://auth.oficina.test?x=1',
    'nao e url',
  ]) {
    it(`recusa emissor ${issuer}`, () => {
      assert.throws(() => loadConfig({ ...ENV, JWT_ISSUER: issuer }), /JWT_ISSUER deve ser uma URL https/);
    });
  }

  it('recusa TTL nao inteiro', () => {
    assert.throws(() => loadConfig({ ...ENV, JWT_TTL_SECONDS: '90.5' }), /JWT_TTL_SECONDS/);
  });
});
