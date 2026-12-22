const ACCEPTED_FORMAT = /^[0-9.\-/ ]{11,20}$/;
const REPEATED_DIGITS = /^(\d)\1+$/;
const CNPJ_WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

export function parseDocument(input) {
  if (typeof input !== 'string' || !ACCEPTED_FORMAT.test(input)) {
    return null;
  }

  const digits = input.replace(/\D/g, '');

  if (REPEATED_DIGITS.test(digits)) {
    return null;
  }

  if (digits.length === 11) {
    return isValidCpf(digits) ? { type: 'cpf', value: digits } : null;
  }

  if (digits.length === 14) {
    return isValidCnpj(digits) ? { type: 'cnpj', value: digits } : null;
  }

  return null;
}

export function maskDocument(value) {
  return '*'.repeat(value.length - 2) + value.slice(-2);
}

function isValidCpf(digits) {
  for (let position = 9; position < 11; position += 1) {
    let sum = 0;

    for (let index = 0; index < position; index += 1) {
      sum += Number(digits[index]) * (position + 1 - index);
    }

    if (Number(digits[position]) !== ((sum * 10) % 11) % 10) {
      return false;
    }
  }

  return true;
}

function isValidCnpj(digits) {
  for (let position = 12; position < 14; position += 1) {
    const offset = 13 - position;
    let sum = 0;

    for (let index = 0; index < position; index += 1) {
      sum += Number(digits[index]) * CNPJ_WEIGHTS[index + offset];
    }

    const remainder = sum % 11;
    const expected = remainder < 2 ? 0 : 11 - remainder;

    if (Number(digits[position]) !== expected) {
      return false;
    }
  }

  return true;
}
