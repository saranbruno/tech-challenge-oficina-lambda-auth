import { AuthenticationUnavailable } from '../application/errors.js';

export function createLogger({ write = (line) => process.stdout.write(`${line}\n`), now = () => new Date() } = {}) {
  function log(level, message, fields) {
    write(JSON.stringify({
      timestamp: now().toISOString(),
      level,
      service: 'tc-oficina-auth',
      message,
      ...fields,
    }));
  }

  return {
    info: (message, fields = {}) => log('info', message, fields),
    warn: (message, fields = {}) => log('warn', message, fields),
    error: (message, fields = {}) => log('error', message, fields),
  };
}

export function describeError(error) {
  const cause = error?.cause;

  return {
    error: error?.name ?? 'Error',
    ...(error instanceof AuthenticationUnavailable ? { error_message: error.message } : {}),
    ...(cause === undefined ? {} : { cause: cause?.name ?? 'Error', cause_code: cause?.code }),
  };
}
