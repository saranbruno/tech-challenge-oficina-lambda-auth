import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAuthenticateCustomer } from '../../src/application/authenticate-customer.js';
import { AuthenticationUnavailable, InvalidCredentials } from '../../src/application/errors.js';

function setup(customer) {
  const lookups = [];
  const issued = [];
  const authenticate = createAuthenticateCustomer({
    customers: {
      async findByDocument(document) {
        lookups.push(document);

        if (customer instanceof Error) {
          throw customer;
        }

        return customer;
      },
    },
    tokens: {
      async issue(customerId) {
        issued.push(customerId);

        return { accessToken: 'signed-token', expiresIn: 900 };
      },
    },
  });

  return { authenticate, lookups, issued };
}

describe('authenticateCustomer', () => {
  it('emite o token para cliente ativo usando o documento normalizado', async () => {
    const { authenticate, lookups, issued } = setup({ id: '42', status: 'active' });

    const result = await authenticate('529.982.247-25');

    assert.deepEqual(result, {
      customerId: '42',
      document: { type: 'cpf', value: '52998224725' },
      accessToken: 'signed-token',
      expiresIn: 900,
    });
    assert.deepEqual(lookups, ['52998224725']);
    assert.deepEqual(issued, ['42']);
  });

  it('recusa documento invalido sem consultar o banco', async () => {
    const { authenticate, lookups, issued } = setup({ id: '42', status: 'active' });

    await assert.rejects(authenticate('529.982.247-26'), (error) => {
      assert.ok(error instanceof InvalidCredentials);
      assert.equal(error.reason, 'invalid_document');
      assert.equal(error.document, null);

      return true;
    });
    assert.deepEqual(lookups, []);
    assert.deepEqual(issued, []);
  });

  it('recusa cliente inexistente', async () => {
    const { authenticate, issued } = setup(null);

    await assert.rejects(authenticate('04.252.011/0001-10'), (error) => {
      assert.equal(error.reason, 'customer_not_found');
      assert.deepEqual(error.document, { type: 'cnpj', value: '04252011000110' });

      return true;
    });
    assert.deepEqual(issued, []);
  });

  it('recusa cliente inativo com a mesma mensagem', async () => {
    const { authenticate, issued } = setup({ id: '7', status: 'inactive' });

    await assert.rejects(authenticate('52998224725'), (error) => {
      assert.equal(error.reason, 'customer_inactive');
      assert.equal(error.message, 'Documento invalido ou cliente sem acesso.');

      return true;
    });
    assert.deepEqual(issued, []);
  });

  it('propaga indisponibilidade do banco', async () => {
    const { authenticate } = setup(new AuthenticationUnavailable('Falha ao consultar o banco.'));

    await assert.rejects(authenticate('52998224725'), AuthenticationUnavailable);
  });
});
