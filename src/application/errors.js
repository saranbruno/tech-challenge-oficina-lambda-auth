export class InvalidCredentials extends Error {
  constructor(reason, document = null) {
    super('Documento invalido ou cliente sem acesso.');
    this.name = 'InvalidCredentials';
    this.reason = reason;
    this.document = document;
  }
}

export class AuthenticationUnavailable extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'AuthenticationUnavailable';
  }
}
