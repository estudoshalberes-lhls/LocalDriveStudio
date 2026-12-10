import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHEET_MAX_AUTO_COL_WIDTH,
  SHEET_MAX_EXPLICIT_FIT_WIDTH,
  SHEET_MIN_COL_WIDTH,
  computeAllColumnWidthsPx,
  computeColumnAutoWidthPx,
  generateAutoFillValues,
  measureSheetTextWidthPx,
  pxToXlsxWch,
  shiftFormulaReferences,
  xlsxColInfoToPx,
} from '../src/components/editors/sheetUtils';

describe('planilhas: auto-ajuste e medidas de coluna', () => {
  it('expande largura da coluna acima do antigo limite de 480px conforme o texto', () => {
    const longCell = 'Descrição detalhada do procedimento licitatório e anexos contratuais completos para análise técnica';
    const grid = [
      ['Item', 'Descrição'],
      ['1', longCell],
    ];
    const width = computeColumnAutoWidthPx(grid, 1, 'B');
    assert.ok(width > 480, `esperava largura > 480px, recebeu ${width}px`);
    assert.ok(width <= SHEET_MAX_AUTO_COL_WIDTH);
  });

  it('mede múltiplas linhas usando a linha mais larga e respeita largura mínima', () => {
    const multi = 'curto\numa linha intermediária bem maior aqui\nfim';
    const singleLong = 'uma linha intermediária bem maior aqui';
    assert.equal(measureSheetTextWidthPx(multi), measureSheetTextWidthPx(singleLong));

    const emptyWidth = computeColumnAutoWidthPx([[''], ['']], 0, 'A');
    assert.equal(emptyWidth, SHEET_MIN_COL_WIDTH);
  });

  it('permite ajuste explícito além de 760px até SHEET_MAX_EXPLICIT_FIT_WIDTH', () => {
    const huge = 'X'.repeat(160);
    const w = computeColumnAutoWidthPx([[huge]], 0, 'A', { maxWidth: SHEET_MAX_EXPLICIT_FIT_WIDTH });
    assert.ok(w > SHEET_MAX_AUTO_COL_WIDTH);
    assert.ok(w <= SHEET_MAX_EXPLICIT_FIT_WIDTH);
  });

  it('converte hints wpx/wch do XLSX e calcula todas as colunas', () => {
    assert.equal(xlsxColInfoToPx({ wpx: 240 }), 240);
    const wchPx = xlsxColInfoToPx({ wch: 30 });
    assert.ok(wchPx && wchPx > 200);
    assert.ok(pxToXlsxWch(246) >= 29);

    const map = computeAllColumnWidthsPx(
      [
        ['Código', 'Observação longa'],
        ['001', 'Texto suficientemente comprido para expandir coluna'],
      ],
      2,
      (i) => (i === 0 ? 'A' : 'B'),
      [150, undefined]
    );
    assert.ok(map[0] >= 150);
    assert.ok(map[1] > map[0]);
  });
});

describe('planilhas: alça de preenchimento (Google Sheets Fill Handle)', () => {
  it('ajusta referências relativas em fórmulas respeitando travas $', () => {
    assert.equal(shiftFormulaReferences('=SOMA(A1:B1)+$C$1', 2, 0), '=SOMA(A3:B3)+$C$1');
    assert.equal(shiftFormulaReferences('=A1*B$1', 1, 2), '=C2*D$1');
  });

  it('gera progressões numéricas, datas, meses, rótulos numerados e fórmulas', () => {
    assert.deepEqual(generateAutoFillValues(['10', '20'], 3, 'down'), ['30', '40', '50']);
    assert.deepEqual(generateAutoFillValues(['01/12/2026'], 2, 'down'), ['02/12/2026', '03/12/2026']);
    assert.deepEqual(generateAutoFillValues(['Nov'], 3, 'right'), ['Dez', 'Jan', 'Fev']);
    assert.deepEqual(generateAutoFillValues(['Aula 01'], 2, 'down'), ['Aula 02', 'Aula 03']);
    assert.deepEqual(generateAutoFillValues(['=A1+B1'], 2, 'down'), ['=A2+B2', '=A3+B3']);
  });
});
