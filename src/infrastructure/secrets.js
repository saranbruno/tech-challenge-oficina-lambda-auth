import { readFile } from 'node:fs/promises';
import { GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { AuthenticationUnavailable } from '../application/errors.js';

export function secretsManagerFetcher(client) {
  return async (secretId) => {
    const response = await client.send(new GetSecretValueCommand({ SecretId: secretId }));

    return response.SecretString;
  };
}

export function fileFetcher(path) {
  return async (secretId) => {
    const secrets = JSON.parse(await readFile(path, 'utf8'));
    const value = secrets[secretId];

    return value === undefined ? undefined : JSON.stringify(value);
  };
}

export function createSecretStore({ fetchSecret, ttlSeconds, now = () => Date.now() }) {
  const cache = new Map();

  async function load(secretId) {
    let raw;

    try {
      raw = await fetchSecret(secretId);
    } catch (error) {
      throw new AuthenticationUnavailable('Falha ao ler o segredo.', { cause: error });
    }

    if (typeof raw !== 'string') {
      throw new AuthenticationUnavailable('Segredo sem conteudo textual.');
    }

    try {
      const value = JSON.parse(raw);

      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('O segredo deve ser um objeto JSON.');
      }

      return value;
    } catch (error) {
      throw new AuthenticationUnavailable('Segredo com JSON invalido.', { cause: error });
    }
  }

  return {
    async get(secretId) {
      const cached = cache.get(secretId);

      if (cached !== undefined && cached.expiresAt > now()) {
        return cached.value;
      }

      const pending = load(secretId);
      cache.set(secretId, { value: pending, expiresAt: now() + ttlSeconds * 1000 });

      try {
        return await pending;
      } catch (error) {
        if (cache.get(secretId)?.value === pending) {
          cache.delete(secretId);
        }

        throw error;
      }
    },

    invalidate(secretId) {
      cache.delete(secretId);
    },
  };
}
