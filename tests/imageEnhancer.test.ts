import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_IMAGE_ENHANCE,
  IMAGE_ENHANCE_PRESETS,
  enhanceRgbaBuffer,
  isEnhanceDefault,
} from '../src/utils/imageEnhancer';

describe('imageEnhancer: melhoria local de qualidade de imagens', () => {
  it('mantém buffer idêntico quando configurações estão no padrão', () => {
    assert.equal(isEnhanceDefault(DEFAULT_IMAGE_ENHANCE), true);
    const src = new Uint8ClampedArray([
      40, 60, 80, 255, 100, 120, 140, 255, 200, 210, 220, 255,
      50, 70, 90, 255, 110, 130, 150, 255, 210, 220, 230, 255,
      60, 80, 100, 255, 120, 140, 160, 255, 220, 230, 240, 255,
    ]);
    const out = enhanceRgbaBuffer(src, 3, 3, DEFAULT_IMAGE_ENHANCE);
    assert.deepEqual(Array.from(out), Array.from(src));
  });

  it('auto-níveis expande alcance dinâmico de uma imagem lavada/cinza', () => {
    // 4x4 low-contrast gray image between 90 and 150
    const w = 4;
    const h = 4;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const val = 90 + Math.round((i / (w * h - 1)) * 60);
      src[i * 4] = val;
      src[i * 4 + 1] = val;
      src[i * 4 + 2] = val;
      src[i * 4 + 3] = 255;
    }
    const out = enhanceRgbaBuffer(src, w, h, {
      ...DEFAULT_IMAGE_ENHANCE,
      autoLevels: 100,
    });
    // Darkest pixel gets darker and brightest pixel gets brighter
    assert.ok(out[0] < src[0], `esperava pixel escuro < ${src[0]}, veio ${out[0]}`);
    const last = (w * h - 1) * 4;
    assert.ok(out[last] > src[last], `esperava pixel claro > ${src[last]}, veio ${out[last]}`);
    assert.equal(out[3], 255);
  });

  it('Unsharp Mask (nitidez) reforça bordas mantendo canal alfa intacto', () => {
    // 5x5 image with bright center pixel on dark background
    const w = 5;
    const h = 5;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      src[i * 4] = 80;
      src[i * 4 + 1] = 80;
      src[i * 4 + 2] = 80;
      src[i * 4 + 3] = 255;
    }
    const center = (2 * w + 2) * 4;
    src[center] = 180;
    src[center + 1] = 180;
    src[center + 2] = 180;

    const out = enhanceRgbaBuffer(src, w, h, {
      ...DEFAULT_IMAGE_ENHANCE,
      sharpness: 80,
    });
    assert.ok(out[center] > 180, `esperava borda reforçada > 180, veio ${out[center]}`);
    assert.equal(out[center + 3], 255);
  });

  it('presets incluem Auto HD e Ultra Nítida 2x com valores válidos', () => {
    const autoHd = IMAGE_ENHANCE_PRESETS.find((p) => p.id === 'auto-hd');
    const ultra = IMAGE_ENHANCE_PRESETS.find((p) => p.id === 'ultra-sharp');
    assert.ok(autoHd);
    assert.ok(ultra);
    assert.equal(ultra.settings.upscale, 2);
    assert.equal(isEnhanceDefault(autoHd.settings), false);
  });
});
