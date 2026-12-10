import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHEET_MAX_AUTO_COL_WIDTH,
  SHEET_MAX_EXPLICIT_FIT_WIDTH,
  SHEET_MIN_COL_WIDTH,
  computeAllColumnWidthsPx,
  computeColumnAutoWidthPx,
  measureSheetTextWidthPx,
  pxToXlsxWch,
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
