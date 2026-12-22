import { generateKeyPairSync } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const secrets = {
  'local/database/auth': {
    engine: 'postgres',
    host: process.env.LOCAL_DB_HOST ?? 'postgres',
    port: 5432,
    dbname: 'oficina',
    schema: 'public',
    username: 'postgres',
    password: 'postgres',
    sslmode: 'disable',
  },
  'local/auth/signing-key': {
    kid: `local-${new Date().toISOString().slice(0, 10)}`,
    private_key: privateKey,
  },
};

await mkdir('.local', { recursive: true, mode: 0o700 });
await writeFile('.local/secrets.json', `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o644 });
process.stdout.write('Segredos locais gravados em .local/secrets.json\n');
