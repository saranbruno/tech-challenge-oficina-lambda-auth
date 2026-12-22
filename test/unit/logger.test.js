import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLogger, describeError } from '../../src/infrastructure/logger.js';
import { AuthenticationUnavailable } from '../../src/application/errors.js';

describe('createLogger', () => {
  it('escreve uma linha JSON por evento com nivel e servico', () => {
    const lines = [];
    const logger = createLogger({ write: (line) => lines.push(line), now: () => new Date('2026-12-22T12:00:00Z') });

    logger.info('auth.succeeded', { correlation_id: 'abc' });
    logger.warn('db.pool_error');
    logger.error('auth.unavailable', { correlation_id: 'def' });

    assert.deepEqual(lines.map((line) => JSON.parse(line)), [
      { timestamp: '2026-12-22T12:00:00.000Z', level: 'info', service: 'tc-oficina-auth', message: 'auth.succeeded', correlation_id: 'abc' },
      { timestamp: '2026-12-22T12:00:00.000Z', level: 'warn', service: 'tc-oficina-auth', message: 'db.pool_error' },
      { timestamp: '2026-12-22T12:00:00.000Z', level: 'error', service: 'tc-oficina-auth', message: 'auth.unavailable', correlation_id: 'def' },
    ]);
  });

  it('usa a saida padrao por omissao', () => {
    const original = process.stdout.write;
    const written = [];
    process.stdout.write = (chunk) => written.push(chunk);

    try {
      createLogger().info('teste');
    } finally {
      process.stdout.write = original;
    }

    assert.equal(JSON.parse(written[0]).message, 'teste');
  });
});

describe('describeError', () => {
  it('expoe mensagem somente dos erros da propria Function', () => {
    assert.deepEqual(describeError(new AuthenticationUnavailable('Falha.', { cause: { code: '28P01' } })), {
      error: 'AuthenticationUnavailable',
      error_message: 'Falha.',
      cause: 'Error',
      cause_code: '28P01',
    });
    assert.deepEqual(describeError(new RangeError('dados do cliente')), { error: 'RangeError' });
    assert.deepEqual(describeError(undefined), { error: 'Error' });
  });
});
