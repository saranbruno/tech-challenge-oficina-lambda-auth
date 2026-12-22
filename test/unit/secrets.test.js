import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { AuthenticationUnavailable } from '../../src/application/errors.js';
import { createSecretStore, fileFetcher, secretsManagerFetcher } from '../../src/infrastructure/secrets.js';

describe('createSecretStore', () => {
  it('mantem o segredo em cache ate o fim do TTL', async () => {
    let clock = 0;
    let calls = 0;
    const store = createSecretStore({
      fetchSecret: async () => JSON.stringify({ version: ++calls }),
      ttlSeconds: 300,
      now: () => clock,
    });

    assert.deepEqual(await store.get('db'), { version: 1 });
    clock = 299_000;
    assert.deepEqual(await store.get('db'), { version: 1 });
    clock = 300_000;
    assert.deepEqual(await store.get('db'), { version: 2 });
    store.invalidate('db');
    assert.deepEqual(await store.get('db'), { version: 3 });
  });

  it('compartilha a mesma leitura entre chamadas concorrentes', async () => {
    let calls = 0;
    const store = createSecretStore({
      fetchSecret: async () => {
        calls += 1;

        return '{"a":1}';
      },
      ttlSeconds: 60,
    });

    const [first, second] = await Promise.all([store.get('x'), store.get('x')]);

    assert.equal(first, second);
    assert.equal(calls, 1);
  });

  for (const [label, fetchSecret] of [
    ['falha de leitura', async () => { throw new Error('AccessDenied'); }],
    ['segredo binario', async () => undefined],
    ['JSON invalido', async () => '{'],
    ['JSON que nao e objeto', async () => '[1]'],
    ['JSON nulo', async () => 'null'],
  ]) {
    it(`converte ${label} em indisponibilidade e nao guarda o erro`, async () => {
      let attempts = 0;
      const store = createSecretStore({
        fetchSecret: async (id) => {
          attempts += 1;

          return attempts === 1 ? fetchSecret(id) : '{"ok":true}';
        },
        ttlSeconds: 60,
      });

      await assert.rejects(store.get('x'), AuthenticationUnavailable);
      assert.deepEqual(await store.get('x'), { ok: true });
    });
  }
});

describe('fetchers', () => {
  it('le o SecretString do Secrets Manager pelo id', async () => {
    const sent = [];
    const fetchSecret = secretsManagerFetcher({
      async send(command) {
        sent.push(command.input);

        return { SecretString: '{"a":1}' };
      },
    });

    assert.equal(await fetchSecret('tc-oficina/homolog/database/auth'), '{"a":1}');
    assert.deepEqual(sent, [{ SecretId: 'tc-oficina/homolog/database/auth' }]);
  });

  it('le segredos locais de um arquivo JSON', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'secrets-'));
    const path = join(directory, 'secrets.json');
    await writeFile(path, JSON.stringify({ db: { host: 'localhost' } }));

    const fetchSecret = fileFetcher(path);

    assert.equal(await fetchSecret('db'), '{"host":"localhost"}');
    assert.equal(await fetchSecret('outro'), undefined);
  });
});
