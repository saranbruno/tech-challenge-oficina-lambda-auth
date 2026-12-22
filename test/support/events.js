export function httpEvent(method, rawPath, { body, isBase64Encoded = false, requestId = 'req-123' } = {}) {
  return {
    version: '2.0',
    rawPath,
    isBase64Encoded,
    requestContext: { requestId, http: { method, path: rawPath } },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  };
}

export function memoryLogger() {
  const entries = [];
  const push = (level) => (message, fields = {}) => entries.push({ level, message, ...fields });

  return { entries, info: push('info'), warn: push('warn'), error: push('error') };
}
