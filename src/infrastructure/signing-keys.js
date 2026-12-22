import { createPrivateKey, createPublicKey } from 'node:crypto';
import { exportJWK } from 'jose';
import { AuthenticationUnavailable } from '../application/errors.js';

const KID_FORMAT = /^[A-Za-z0-9._-]{1,64}$/;
const MINIMUM_MODULUS_BITS = 2048;

export async function parseSigningKeys(secret) {
  const kid = secret.kid;

  if (typeof kid !== 'string' || !KID_FORMAT.test(kid)) {
    throw new AuthenticationUnavailable('Chave de assinatura sem kid valido.');
  }

  const privateKey = rsaKey(() => createPrivateKey(secret.private_key));
  const retired = secret.retired_public_keys ?? [];

  if (!Array.isArray(retired)) {
    throw new AuthenticationUnavailable('Lista de chaves publicas aposentadas invalida.');
  }

  const publicKeys = [{ kid, key: createPublicKey(privateKey) }];

  for (const entry of retired) {
    if (typeof entry?.kid !== 'string' || !KID_FORMAT.test(entry.kid)) {
      throw new AuthenticationUnavailable('Chave publica aposentada sem kid valido.');
    }

    if (publicKeys.some((existing) => existing.kid === entry.kid)) {
      throw new AuthenticationUnavailable('Kid repetido nas chaves de assinatura.');
    }

    publicKeys.push({ kid: entry.kid, key: rsaKey(() => createPublicKey(entry.public_key)) });
  }

  const keys = [];

  for (const { kid: keyId, key } of publicKeys) {
    const { kty, n, e } = await exportJWK(key);
    keys.push({ kty, kid: keyId, use: 'sig', alg: 'RS256', n, e });
  }

  return { kid, privateKey, jwks: { keys } };
}

export function createSigningKeyProvider({ secrets, secretId }) {
  let source = null;
  let parsed = null;

  return async () => {
    const secret = await secrets.get(secretId);

    if (secret !== source) {
      parsed = parseSigningKeys(secret);
      source = secret;
    }

    try {
      return await parsed;
    } catch (error) {
      if (source === secret) {
        source = null;
        secrets.invalidate(secretId);
      }

      throw error;
    }
  };
}

function rsaKey(factory) {
  let key;

  try {
    key = factory();
  } catch (error) {
    throw new AuthenticationUnavailable('Chave de assinatura ilegivel.', { cause: error });
  }

  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < MINIMUM_MODULUS_BITS) {
    throw new AuthenticationUnavailable('A chave de assinatura deve ser RSA com pelo menos 2048 bits.');
  }

  return key;
}
