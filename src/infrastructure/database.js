import pg from 'pg';
import { AuthenticationUnavailable } from '../application/errors.js';

const SCHEMA_FORMAT = /^[a-z_][a-z0-9_]{0,62}$/;
const CREDENTIAL_ERRORS = new Set(['28P01', '28000', '3D000']);

export function poolConfig(secret) {
  const { host, port, dbname, username, password, schema, sslmode = 'verify-full' } = secret;

  if ([host, dbname, username, password].some((value) => typeof value !== 'string' || value === '')) {
    throw new AuthenticationUnavailable('Segredo do banco incompleto.');
  }

  if (schema !== undefined && (typeof schema !== 'string' || !SCHEMA_FORMAT.test(schema))) {
    throw new AuthenticationUnavailable('Schema do banco invalido.');
  }

  const ssl = { 'verify-full': { rejectUnauthorized: true }, disable: false }[sslmode];

  if (ssl === undefined) {
    throw new AuthenticationUnavailable('Modo TLS do banco nao suportado.');
  }

  return {
    host,
    port: Number(port ?? 5432),
    database: dbname,
    user: username,
    password,
    ssl,
    max: 1,
    idleTimeoutMillis: 0,
    connectionTimeoutMillis: 3000,
    query_timeout: 3000,
    statement_timeout: 2000,
    application_name: 'tc-oficina-auth',
    ...(schema === undefined ? {} : { options: `-c search_path=${schema}` }),
  };
}

export function createDatabase({
  secrets,
  secretId,
  createPool = (config) => new pg.Pool(config),
  onPoolError = () => {},
}) {
  let current = null;

  async function pool() {
    const secret = await secrets.get(secretId);

    if (current?.secret === secret) {
      return current.pool;
    }

    const config = poolConfig(secret);
    const previous = current;
    const created = createPool(config);
    created.on('error', onPoolError);
    current = { secret, pool: created };

    if (previous !== null) {
      await previous.pool.end().catch(() => {});
    }

    return created;
  }

  return {
    async query(text, values) {
      const activePool = await pool();

      try {
        return await activePool.query(text, values);
      } catch (error) {
        if (CREDENTIAL_ERRORS.has(error.code)) {
          secrets.invalidate(secretId);
        }

        throw new AuthenticationUnavailable('Falha ao consultar o banco.', { cause: error });
      }
    },

    async close() {
      if (current !== null) {
        await current.pool.end();
        current = null;
      }
    },
  };
}
