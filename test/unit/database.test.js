import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AuthenticationUnavailable } from '../../src/application/errors.js';
import { createCustomerRepository } from '../../src/infrastructure/customer-repository.js';
import { createDatabase, poolConfig } from '../../src/infrastructure/database.js';

const SECRET = {
  engine: 'postgres',
  host: 'db.internal',
  port: 5432,
  dbname: 'oficina',
  schema: 'homolog',
  username: 'tc_oficina_auth_homolog',
  password: 'secret-password',
  sslmode: 'verify-full',
};

function fakePool(behaviour = async () => ({ rows: [] })) {
  const pool = {
    queries: [],
    ended: false,
    listeners: {},
    on(event, listener) {
      this.listeners[event] = listener;
    },
    async query(text, values) {
      this.queries.push({ text, values });

      return behaviour(text, values);
    },
    async end() {
      this.ended = true;
    },
  };

  return pool;
}

function secretStore(initial) {
  const store = {
    value: initial,
    invalidated: [],
    async get() {
      return store.value;
    },
    invalidate(id) {
      store.invalidated.push(id);
    },
  };

  return store;
}

describe('poolConfig', () => {
  it('monta a conexao com TLS verificado, uma conexao e o schema do ambiente', () => {
    assert.deepEqual(poolConfig(SECRET), {
      host: 'db.internal',
      port: 5432,
      database: 'oficina',
      user: 'tc_oficina_auth_homolog',
      password: 'secret-password',
      ssl: { rejectUnauthorized: true },
      max: 1,
      idleTimeoutMillis: 0,
      connectionTimeoutMillis: 3000,
      query_timeout: 3000,
      statement_timeout: 2000,
      application_name: 'tc-oficina-auth',
      options: '-c search_path=homolog',
    });
  });

  it('usa verify-full e a porta padrao quando omitidos e permite desligar TLS no ambiente local', () => {
    const { sslmode: _sslmode, port: _port, schema: _schema, ...minimal } = SECRET;

    assert.deepEqual(poolConfig(minimal).ssl, { rejectUnauthorized: true });
    assert.equal(poolConfig(minimal).port, 5432);
    assert.equal(poolConfig(minimal).options, undefined);
    assert.equal(poolConfig({ ...SECRET, sslmode: 'disable' }).ssl, false);
  });

  for (const [label, secret] of [
    ['sem host', { ...SECRET, host: '' }],
    ['sem senha', { ...SECRET, password: undefined }],
    ['schema com injecao', { ...SECRET, schema: 'homolog; drop table customers' }],
    ['schema que nao e texto', { ...SECRET, schema: 1 }],
    ['modo TLS fraco', { ...SECRET, sslmode: 'require' }],
  ]) {
    it(`recusa segredo ${label}`, () => {
      assert.throws(() => poolConfig(secret), AuthenticationUnavailable);
    });
  }
});

describe('createDatabase', () => {
  it('reaproveita o pool entre invocacoes e recria quando o segredo muda', async () => {
    const secrets = secretStore(SECRET);
    const pools = [];
    const errors = [];
    const database = createDatabase({
      secrets,
      secretId: 'db',
      createPool: (config) => {
        const pool = fakePool();
        pool.config = config;
        pools.push(pool);

        return pool;
      },
      onPoolError: (error) => errors.push(error),
    });

    await database.query('SELECT 1');
    await database.query('SELECT 2');
    assert.equal(pools.length, 1);

    pools[0].listeners.error(new Error('idle'));
    assert.equal(errors.length, 1);

    secrets.value = { ...SECRET, password: 'rotated' };
    await database.query('SELECT 3');

    assert.equal(pools.length, 2);
    assert.equal(pools[0].ended, true);
    assert.equal(pools[1].config.password, 'rotated');

    await database.close();
    assert.equal(pools[1].ended, true);
    await database.close();
  });

  it('invalida o segredo quando a credencial e recusada', async () => {
    const secrets = secretStore(SECRET);
    const database = createDatabase({
      secrets,
      secretId: 'db',
      createPool: () => fakePool(async () => {
        throw Object.assign(new Error('password authentication failed'), { code: '28P01' });
      }),
    });

    await assert.rejects(database.query('SELECT 1'), (error) => {
      assert.ok(error instanceof AuthenticationUnavailable);
      assert.equal(error.cause.code, '28P01');

      return true;
    });
    assert.deepEqual(secrets.invalidated, ['db']);
  });

  it('nao invalida o segredo em falhas de rede', async () => {
    const secrets = secretStore(SECRET);
    const database = createDatabase({
      secrets,
      secretId: 'db',
      createPool: () => fakePool(async () => {
        throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
      }),
    });

    await assert.rejects(database.query('SELECT 1'), AuthenticationUnavailable);
    assert.deepEqual(secrets.invalidated, []);
  });
});

describe('createCustomerRepository', () => {
  it('consulta por parametro e devolve id como texto e status', async () => {
    const queries = [];
    const repository = createCustomerRepository({
      database: {
        async query(text, values) {
          queries.push({ text, values });

          return { rows: [{ id: 42, status: 'inactive' }] };
        },
      },
    });

    assert.deepEqual(await repository.findByDocument('52998224725'), { id: '42', status: 'inactive' });
    assert.deepEqual(queries, [{
      text: 'SELECT id, status FROM customers WHERE document = $1 LIMIT 1',
      values: ['52998224725'],
    }]);
  });

  it('devolve nulo quando o cliente nao existe', async () => {
    const repository = createCustomerRepository({ database: { query: async () => ({ rows: [] }) } });

    assert.equal(await repository.findByDocument('52998224725'), null);
  });
});
