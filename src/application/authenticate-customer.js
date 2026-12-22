import { parseDocument } from '../domain/document.js';
import { InvalidCredentials } from './errors.js';

export function createAuthenticateCustomer({ customers, tokens }) {
  return async function authenticateCustomer(input) {
    const document = parseDocument(input);

    if (document === null) {
      throw new InvalidCredentials('invalid_document');
    }

    const customer = await customers.findByDocument(document.value);

    if (customer === null) {
      throw new InvalidCredentials('customer_not_found', document);
    }

    if (customer.status !== 'active') {
      throw new InvalidCredentials('customer_inactive', document);
    }

    const token = await tokens.issue(customer.id);

    return { customerId: customer.id, document, ...token };
  };
}
