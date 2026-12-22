import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createLocalJWKSet, jwtVerify } from 'jose';
import pg from 'pg';
import { AuthenticationUnavailable } from '../../src/application/errors.js';
import { buildHandler } from '../../src/handler.js';
import { createCustomerRepository } from '../../src/infrastructure/customer-repository.js';
import { createDatabase } from '../../src/infrastructure/database.js';
import { createSecretStore } from '../../src/infrastructure/secrets.js';
import { httpEvent, memoryLogger } from '../support/events.js';
import { signingSecret } from '../support/keys.js';

const ADMIN_URL = process.env.TEST_DATABASE_URL;
const SCHEMA = 'auth_it';
const ROLE = 'tc_oficina_auth_it';
const PASSWORD = 'integration-only';
const ISSUER = 'https://auth.oficina.test';
const AUDIENCE = 'tech-challenge-oficina-api';

describe('integracao com PostgreSQL', { skip: ADMIN_URL ? false : 'TEST_DATABASE_URL nao definido' }, () => {
  let admin;
  let secret;
  const databases = [];

  function database(overrides = {}) {
    const store = createSecretStore({ fetchSecret: async () => JSON.stringify({ ...secret, ...overrides }), ttlSeconds: 60 });
    const created = createDatabase({ secrets: store, secretId: 'db' });
    databases.push(created);

    return created;
  }

  before(async () => {
    admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    const url = new URL(ADMIN_URL);
    secret = {
      engine: 'postgres',
      host: url.hostname,
      port: Number(url.port || 5432),
      dbname: url.pathname.slice(1),
      schema: SCHEMA,
      username: ROLE,
      password: PASSWORD,
      sslmode: 'disable',
    };

    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.query(`DROP ROLE IF EXISTS ${ROLE}`);
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);
    await admin.query(`
      CREATE TABLE ${SCHEMA}.customers (
        id bigserial PRIMARY KEY,
        name varchar(255) NOT NULL,
        document varchar(14) NOT NULL UNIQUE,
        document_type varchar(4) NOT NULL CHECK (document_type IN ('cpf', 'cnpj')),
        status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at timestamp NULL,
        updated_at timestamp NULL
      )`);
    await admin.query(`
      INSERT INTO ${SCHEMA}.customers (name, document, document_type, status) VALUES
        ('Cliente ativo', '52998224725', 'cpf', 'active'),
        ('Empresa ativa', '04252011000110', 'cnpj', 'active'),
        ('Cliente inativo', '11144477735', 'cpf', 'inactive')`);
    await admin.query(`CREATE ROLE ${ROLE} LOGIN PASSWORD '${PASSWORD}'`);
    await admin.query(`GRANT USAGE ON SCHEMA ${SCHEMA} TO ${ROLE}`);
    await admin.query(`GRANT SELECT ON ALL TABLES IN SCHEMA ${SCHEMA} TO ${ROLE}`);
    await admin.query(`ALTER ROLE ${ROLE} SET default_transaction_read_only = on`);
  });

  after(async () => {
    for (const created of databases) {
      await created.close();
    }

    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.query(`DROP ROLE IF EXISTS ${ROLE}`);
    await admin.end();
  });

  it('consulta existencia e status com a role somente leitura e o schema do segredo', async () => {
    const repository = createCustomerRepository({ database: database() });

    const active = await repository.findByDocument('52998224725');
    const company = await repository.findByDocument('04252011000110');

    assert.match(active.id, /^[1-9][0-9]*$/);
    assert.equal(active.status, 'active');
    assert.equal(company.status, 'active');
    assert.equal((await repository.findByDocument('11144477735')).status, 'inactive');
    assert.equal(await repository.findByDocument('00000000191'), null);
  });

  it('reaproveita a mesma conexao entre consultas', async () => {
    const db = database();

    const first = await db.query('SELECT pg_backend_pid() AS pid');
    const second = await db.query('SELECT pg_backend_pid() AS pid');

    assert.equal(first.rows[0].pid, second.rows[0].pid);
  });

  it('nao permite escrita pela role da Function', async () => {
    await assert.rejects(
      database().query(`UPDATE ${SCHEMA}.customers SET status = 'inactive'`),
      (error) => error instanceof AuthenticationUnavailable && error.cause.code === '25006',
    );
  });

  it('converte senha errada em indisponibilidade', async () => {
    await assert.rejects(
      database({ password: 'errada' }).query('SELECT 1'),
      (error) => error instanceof AuthenticationUnavailable && error.cause.code === '28P01',
    );
  });

  it('autentica de ponta a ponta pela Function com resposta generica', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'auth-it-'));
    const secretsFile = join(directory, 'secrets.json');
    await writeFile(secretsFile, JSON.stringify({ db: secret, key: signingSecret('it-key') }));
    const logger = memoryLogger();
    const handle = buildHandler({
      JWT_ISSUER: ISSUER,
      JWT_AUDIENCE: AUDIENCE,
      DATABASE_SECRET_ID: 'db',
      SIGNING_KEY_SECRET_ID: 'key',
      SECRETS_FILE: secretsFile,
    }, {
      logger,
      createPool: (config) => {
        const pool = new pg.Pool(config);
        databases.push({ close: () => pool.end() });

        return pool;
      },
    });

    const success = await handle(httpEvent('POST', '/auth', { body: { document: '04.252.011/0001-10' } }));
    const jwks = JSON.parse((await handle(httpEvent('GET', '/.well-known/jwks.json'))).body);
    const rejected = await Promise.all(['529.982.247-26', '000.000.001-91', '111.444.777-35'].map((document) =>
      handle(httpEvent('POST', '/auth', { body: { document } }))));

    assert.equal(success.statusCode, 200);
    const { payload } = await jwtVerify(JSON.parse(success.body).access_token, createLocalJWKSet(jwks), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['RS256'],
    });
    const { rows } = await admin.query(`SELECT id::text FROM ${SCHEMA}.customers WHERE document = '04252011000110'`);
    assert.equal(payload.sub, rows[0].id);

    for (const response of rejected) {
      assert.equal(response.statusCode, 401);
      assert.equal(response.body, rejected[0].body);
    }

    assert.deepEqual(
      logger.entries.filter((entry) => entry.message === 'auth.rejected').map((entry) => entry.reason).sort(),
      ['customer_inactive', 'customer_not_found', 'invalid_document'],
    );
  });
});
