import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { maskDocument, parseDocument } from '../../src/domain/document.js';

describe('parseDocument', () => {
  it('aceita CPF valido com e sem pontuacao', () => {
    assert.deepEqual(parseDocument('529.982.247-25'), { type: 'cpf', value: '52998224725' });
    assert.deepEqual(parseDocument('52998224725'), { type: 'cpf', value: '52998224725' });
    assert.deepEqual(parseDocument('111 444 777 35'), { type: 'cpf', value: '11144477735' });
  });

  it('aceita CNPJ valido com e sem pontuacao', () => {
    assert.deepEqual(parseDocument('04.252.011/0001-10'), { type: 'cnpj', value: '04252011000110' });
    assert.deepEqual(parseDocument('11222333000181'), { type: 'cnpj', value: '11222333000181' });
  });

  it('aceita CNPJ cujo resto da soma e menor que dois', () => {
    assert.deepEqual(parseDocument('00.000.000/0001-91'), { type: 'cnpj', value: '00000000000191' });
  });

  for (const [label, input] of [
    ['CPF com primeiro digito verificador errado', '529.982.247-35'],
    ['CPF com segundo digito verificador errado', '529.982.247-26'],
    ['CNPJ com primeiro digito verificador errado', '04.252.011/0001-20'],
    ['CNPJ com segundo digito verificador errado', '04.252.011/0001-11'],
    ['CPF com digitos repetidos', '111.111.111-11'],
    ['CNPJ com digitos repetidos', '00000000000000'],
    ['tamanho intermediario', '5299822472512'],
    ['tamanho menor', '5299822472'],
    ['tamanho maior', '529982247251234'],
    ['letras', '5299822472a'],
    ['letras no meio de pontuacao valida', '529.982.247-2X'],
    ['texto longo', '5'.repeat(40)],
    ['vazio', ''],
  ]) {
    it(`recusa ${label}`, () => {
      assert.equal(parseDocument(input), null);
    });
  }

  for (const input of [undefined, null, 52998224725, {}, ['52998224725']]) {
    it(`recusa entrada que nao e texto: ${JSON.stringify(input)}`, () => {
      assert.equal(parseDocument(input), null);
    });
  }
});

describe('maskDocument', () => {
  it('mantem somente os dois ultimos digitos', () => {
    assert.equal(maskDocument('52998224725'), '*********25');
    assert.equal(maskDocument('04252011000110'), '************10');
  });
});
