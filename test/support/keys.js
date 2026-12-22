import { generateKeyPairSync } from 'node:crypto';

const cache = new Map();

export function rsaKeyPair(name = 'primary', modulusLength = 2048) {
  const cacheKey = `${name}:${modulusLength}`;

  if (!cache.has(cacheKey)) {
    cache.set(cacheKey, generateKeyPairSync('rsa', {
      modulusLength,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    }));
  }

  return cache.get(cacheKey);
}

export function signingSecret(kid = 'test-key', name = 'primary', extra = {}) {
  return { kid, private_key: rsaKeyPair(name).privateKey, ...extra };
}
