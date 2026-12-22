import { randomUUID } from 'node:crypto';
import { AuthenticationUnavailable, InvalidCredentials } from '../application/errors.js';
import { maskDocument } from '../domain/document.js';
import { describeError } from '../infrastructure/logger.js';

const MAX_BODY_BYTES = 1024;
const JWKS_MAX_AGE_SECONDS = 300;

export function createHttpApp({ authenticate, tokens, issuer, logger }) {
  const routes = {
    '/auth': { POST: authenticateRoute },
    '/.well-known/jwks.json': { GET: jwksRoute },
    '/.well-known/openid-configuration': { GET: openIdConfigurationRoute },
  };

  async function authenticateRoute(event, correlationId) {
    const document = readDocument(event);

    if (document === undefined) {
      logger.info('auth.bad_request', { correlation_id: correlationId });

      return json(400, { error: 'invalid_request', message: 'Informe o documento do cliente no campo document.' });
    }

    try {
      const result = await authenticate(document);

      logger.info('auth.succeeded', {
        correlation_id: correlationId,
        customer_id: result.customerId,
        document_type: result.document.type,
        document_masked: maskDocument(result.document.value),
      });

      return json(200, { access_token: result.accessToken, token_type: 'Bearer', expires_in: result.expiresIn });
    } catch (error) {
      if (error instanceof InvalidCredentials) {
        logger.info('auth.rejected', {
          correlation_id: correlationId,
          reason: error.reason,
          ...(error.document === null
            ? {}
            : { document_type: error.document.type, document_masked: maskDocument(error.document.value) }),
        });

        return json(401, { error: 'invalid_credentials', message: error.message });
      }

      throw error;
    }
  }

  async function jwksRoute() {
    return json(200, await tokens.jwks(), { 'cache-control': `public, max-age=${JWKS_MAX_AGE_SECONDS}` });
  }

  async function openIdConfigurationRoute() {
    return json(200, {
      issuer,
      jwks_uri: `${issuer}/.well-known/jwks.json`,
      response_types_supported: ['token'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
    }, { 'cache-control': `public, max-age=${JWKS_MAX_AGE_SECONDS}` });
  }

  return async function handle(event) {
    const correlationId = event?.requestContext?.requestId || randomUUID();
    const method = event?.requestContext?.http?.method;
    const route = routes[event?.rawPath];

    let response;

    if (route === undefined) {
      response = json(404, { error: 'not_found', message: 'Rota nao encontrada.' });
    } else if (route[method] === undefined) {
      response = json(405, { error: 'method_not_allowed', message: 'Metodo nao permitido.' }, {
        allow: Object.keys(route).join(', '),
      });
    } else {
      try {
        response = await route[method](event, correlationId);
      } catch (error) {
        const unavailable = error instanceof AuthenticationUnavailable;

        logger.error(unavailable ? 'auth.unavailable' : 'auth.failed', {
          correlation_id: correlationId,
          route: event.rawPath,
          ...describeError(error),
        });

        response = unavailable
          ? json(503, { error: 'authentication_unavailable', message: 'Autenticacao temporariamente indisponivel.' })
          : json(500, { error: 'internal_error', message: 'Erro interno.' });
      }
    }

    response.headers['x-correlation-id'] = correlationId;

    return response;
  };
}

function readDocument(event) {
  if (typeof event.body !== 'string') {
    return undefined;
  }

  const body = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;

  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) {
    return undefined;
  }

  let payload;

  try {
    payload = JSON.parse(body);
  } catch {
    return undefined;
  }

  if (payload === null || typeof payload !== 'object' || typeof payload.document !== 'string') {
    return undefined;
  }

  return payload.document;
}

function json(statusCode, body, headers = {}) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
    body: JSON.stringify(body),
  };
}
