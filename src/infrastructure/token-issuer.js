import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';

export function createTokenIssuer({
  signingKeys,
  issuer,
  audience,
  ttlSeconds,
  now = () => Date.now(),
  generateId = randomUUID,
}) {
  return {
    async issue(customerId) {
      const keys = await signingKeys();
      const issuedAt = Math.floor(now() / 1000);

      const accessToken = await new SignJWT({})
        .setProtectedHeader({ alg: 'RS256', kid: keys.kid, typ: 'JWT' })
        .setIssuer(issuer)
        .setAudience(audience)
        .setSubject(String(customerId))
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + ttlSeconds)
        .setJti(generateId())
        .sign(keys.privateKey);

      return { accessToken, expiresIn: ttlSeconds };
    },

    async jwks() {
      return (await signingKeys()).jwks;
    },
  };
}
