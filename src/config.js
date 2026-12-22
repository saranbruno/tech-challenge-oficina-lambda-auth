const DEFAULT_TOKEN_TTL_SECONDS = 900;
const DEFAULT_SECRETS_CACHE_TTL_SECONDS = 300;

export class InvalidConfiguration extends Error {
  constructor(problems) {
    super(`Configuracao invalida: ${problems.join(', ')}.`);
    this.name = 'InvalidConfiguration';
    this.problems = problems;
  }
}

export function loadConfig(env) {
  const problems = [];

  const required = (name) => {
    const value = env[name]?.trim();

    if (!value) {
      problems.push(`${name} ausente`);
    }

    return value;
  };

  const integer = (name, fallback, minimum, maximum) => {
    const raw = env[name]?.trim();

    if (!raw) {
      return fallback;
    }

    const value = Number(raw);

    if (!Number.isInteger(value) || value < minimum || value > maximum) {
      problems.push(`${name} fora do intervalo ${minimum}-${maximum}`);
    }

    return value;
  };

  const issuer = required('JWT_ISSUER');

  if (issuer && !isIssuerUrl(issuer)) {
    problems.push('JWT_ISSUER deve ser uma URL https sem barra final');
  }

  const config = {
    issuer,
    audience: required('JWT_AUDIENCE'),
    tokenTtlSeconds: integer('JWT_TTL_SECONDS', DEFAULT_TOKEN_TTL_SECONDS, 60, 3600),
    databaseSecretId: required('DATABASE_SECRET_ID'),
    signingKeySecretId: required('SIGNING_KEY_SECRET_ID'),
    secretsCacheTtlSeconds: integer('SECRETS_CACHE_TTL_SECONDS', DEFAULT_SECRETS_CACHE_TTL_SECONDS, 0, 3600),
    secretsFile: env.SECRETS_FILE?.trim() || null,
  };

  if (problems.length > 0) {
    throw new InvalidConfiguration(problems);
  }

  return config;
}

function isIssuerUrl(value) {
  try {
    const url = new URL(value);
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);

    return (url.protocol === 'https:' || local) && !value.endsWith('/') && url.search === '' && url.hash === '';
  } catch {
    return false;
  }
}
