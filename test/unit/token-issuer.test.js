import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';
import { AuthenticationUnavailable } from '../../src/application/errors.js';
import { createSigningKeyProvider, parseSigningKeys } from '../../src/infrastructure/signing-keys.js';
import { createTokenIssuer } from '../../src/infrastructure/token-issuer.js';
import { rsaKeyPair, signingSecret } from '../support/keys.js';

const ISSUER = 'https://auth.oficina.test';
const AUDIENCE = 'tech-challenge-oficina-api';
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

function issuer(secret = signingSecret(), overrides = {}) {
  return createTokenIssuer({
    signingKeys: async () => parseSigningKeys(secret),
    issuer: ISSUER,
    audience: AUDIENCE,
    ttlSeconds: 900,
    now: () => NOW,
    generateId: () => 'jti-1',
    ...overrides,
  });
}

describe('createTokenIssuer', () => {
  it('emite JWT RS256 com as claims exigidas pela aplicacao', async () => {
    const tokens = issuer();
    const { accessToken, expiresIn } = await tokens.issue('42');

    assert.equal(expiresIn, 900);
    assert.deepEqual(decodeProtectedHeader(accessToken), { alg: 'RS256', kid: 'test-key', typ: 'JWT' });

    const { payload } = await jwtVerify(accessToken, createLocalJWKSet(await tokens.jwks()), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['RS256'],
      currentDate: new Date(NOW + 60_000),
    });

    assert.deepEqual(payload, {
      iss: ISSUER,
      aud: AUDIENCE,
      sub: '42',
      iat: NOW / 1000,
      exp: NOW / 1000 + 900,
      jti: 'jti-1',
    });
  });

  it('gera jti diferente a cada emissao por padrao', async () => {
    const tokens = issuer(signingSecret(), { generateId: undefined });
    const first = await tokens.issue('1');
    const second = await tokens.issue('1');
    const jti = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).jti;

    assert.match(jti(first.accessToken), /^[0-9a-f-]{36}$/);
    assert.notEqual(jti(first.accessToken), jti(second.accessToken));
  });

  it('token expirado deixa de ser aceito', async () => {
    const tokens = issuer();
    const { accessToken } = await tokens.issue('42');

    await assert.rejects(jwtVerify(accessToken, createLocalJWKSet(await tokens.jwks()), {
      issuer: ISSUER,
      audience: AUDIENCE,
      currentDate: new Date(NOW + 901_000),
    }), { code: 'ERR_JWT_EXPIRED' });
  });
});

describe('parseSigningKeys', () => {
  it('publica a chave ativa e as aposentadas sem material privado', async () => {
    const keys = await parseSigningKeys(signingSecret('2026-12', 'primary', {
      retired_public_keys: [{ kid: '2026-11', public_key: rsaKeyPair('retired').publicKey }],
    }));

    assert.equal(keys.kid, '2026-12');
    assert.deepEqual(keys.jwks.keys.map((key) => key.kid), ['2026-12', '2026-11']);

    for (const key of keys.jwks.keys) {
      assert.deepEqual(Object.keys(key).sort(), ['alg', 'e', 'kid', 'kty', 'n', 'use']);
      assert.equal(key.kty, 'RSA');
      assert.equal(key.use, 'sig');
      assert.equal(key.alg, 'RS256');
      assert.ok(Buffer.from(key.n, 'base64url').length >= 256);
    }
  });

  for (const [label, secret] of [
    ['sem kid', { private_key: rsaKeyPair().privateKey }],
    ['kid com caracteres invalidos', signingSecret('kid com espaco')],
    ['chave ilegivel', { kid: 'k', private_key: 'nao e PEM' }],
    ['chave curta', { kid: 'k', private_key: rsaKeyPair('short', 1024).privateKey }],
    ['lista de aposentadas invalida', signingSecret('k', 'primary', { retired_public_keys: 'x' })],
    ['aposentada sem kid', signingSecret('k', 'primary', { retired_public_keys: [{ public_key: rsaKeyPair('retired').publicKey }] })],
    ['kid repetido', signingSecret('k', 'primary', { retired_public_keys: [{ kid: 'k', public_key: rsaKeyPair('retired').publicKey }] })],
  ]) {
    it(`recusa ${label}`, async () => {
      await assert.rejects(parseSigningKeys(secret), AuthenticationUnavailable);
    });
  }

  it('recusa chave que nao e RSA', async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ec', {
      namedCurve: 'P-256',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    await assert.rejects(parseSigningKeys({ kid: 'k', private_key: privateKey }), /RSA/);
  });
});

describe('createSigningKeyProvider', () => {
  it('reaproveita as chaves enquanto o segredo nao muda e relê quando muda', async () => {
    let secret = signingSecret('a');
    const provider = createSigningKeyProvider({
      secrets: { get: async () => secret, invalidate() {} },
      secretId: 'signing',
    });

    const first = await provider();
    assert.equal(await provider(), first);

    secret = signingSecret('b', 'retired');
    assert.equal((await provider()).kid, 'b');
  });

  it('invalida o segredo quando a chave e recusada', async () => {
    const invalidated = [];
    let secret = { kid: 'k', private_key: 'invalida' };
    const provider = createSigningKeyProvider({
      secrets: { get: async () => secret, invalidate: (id) => invalidated.push(id) },
      secretId: 'signing',
    });

    await assert.rejects(provider(), AuthenticationUnavailable);
    await assert.rejects(provider(), AuthenticationUnavailable);
    assert.deepEqual(invalidated, ['signing', 'signing']);

    secret = signingSecret('ok');
    assert.equal((await provider()).kid, 'ok');
  });
});
