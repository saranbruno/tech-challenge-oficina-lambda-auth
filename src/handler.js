import { SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { createAuthenticateCustomer } from './application/authenticate-customer.js';
import { loadConfig } from './config.js';
import { createCustomerRepository } from './infrastructure/customer-repository.js';
import { createDatabase } from './infrastructure/database.js';
import { createLogger, describeError } from './infrastructure/logger.js';
import { createSecretStore, fileFetcher, secretsManagerFetcher } from './infrastructure/secrets.js';
import { createSigningKeyProvider } from './infrastructure/signing-keys.js';
import { createTokenIssuer } from './infrastructure/token-issuer.js';
import { createHttpApp } from './interface/http-app.js';

export function buildHandler(env, { logger = createLogger(), createPool, secretsClient } = {}) {
  let config;

  try {
    config = loadConfig(env);
  } catch (error) {
    logger.error('config.invalid', { ...describeError(error), problems: error.problems });

    return async (event) => ({
      statusCode: 503,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'x-correlation-id': event?.requestContext?.requestId ?? '',
      },
      body: JSON.stringify({ error: 'authentication_unavailable', message: 'Autenticacao temporariamente indisponivel.' }),
    });
  }

  const fetchSecret = config.secretsFile === null
    ? secretsManagerFetcher(secretsClient ?? new SecretsManagerClient({}))
    : fileFetcher(config.secretsFile);
  const secrets = createSecretStore({ fetchSecret, ttlSeconds: config.secretsCacheTtlSeconds });
  const database = createDatabase({
    secrets,
    secretId: config.databaseSecretId,
    ...(createPool === undefined ? {} : { createPool }),
    onPoolError: (error) => logger.warn('db.pool_error', describeError(error)),
  });
  const tokens = createTokenIssuer({
    signingKeys: createSigningKeyProvider({ secrets, secretId: config.signingKeySecretId }),
    issuer: config.issuer,
    audience: config.audience,
    ttlSeconds: config.tokenTtlSeconds,
  });
  const authenticate = createAuthenticateCustomer({
    customers: createCustomerRepository({ database }),
    tokens,
  });

  return createHttpApp({ authenticate, tokens, issuer: config.issuer, logger });
}

let handle;

export async function handler(event) {
  handle ??= buildHandler(process.env);

  return handle(event);
}
