import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_EXPLORER_ZOOM,
  EXPLORER_ZOOM_LABELS,
  FOLDER_COLOR_PRESETS,
  MAX_EXPLORER_ZOOM,
  MIN_EXPLORER_ZOOM,
  clampExplorerZoom,
  computeZoomGridCols,
  getFolderColorPreset,
  getResponsiveGridColsClass,
  makeDriveFolderColorKey,
  makeLocalFolderColorKey,
  readFolderColorMap,
  readStoredExplorerZoom,
  saveFolderColor,
  writeStoredExplorerZoom,
  type ExplorerZoomLevel,
} from '../src/utils/folderVisuals';

interface MockWindowEnv {
  store: Map<string, string>;
  dispatched: Array<{ type: string; detail?: unknown }>;
  restore: () => void;
}

function installMockWindow(): MockWindowEnv {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevCustomEvent = (globalThis as { CustomEvent?: unknown }).CustomEvent;

  const store = new Map<string, string>();
  const dispatched: Array<{ type: string; detail?: unknown }> = [];

  class FakeCustomEvent {
    type: string;
    detail?: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }

  const mockWindow = {
    localStorage: {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
    dispatchEvent: (event: { type: string; detail?: unknown }) => {
      dispatched.push({ type: event.type, detail: event.detail });
      return true;
    },
  };

  (globalThis as { window?: unknown }).window = mockWindow;
  (globalThis as { CustomEvent?: unknown }).CustomEvent = FakeCustomEvent;

  return {
    store,
    dispatched,
    restore: () => {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      if (prevCustomEvent === undefined) {
        delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
      } else {
        (globalThis as { CustomEvent?: unknown }).CustomEvent = prevCustomEvent;
      }
    },
  };
}

describe('folderVisuals: folder color presets & keys', () => {
  it('provides 8 distinct presets with light/dark classes and amber fallback', () => {
    assert.equal(FOLDER_COLOR_PRESETS.length, 8);
    const ids = new Set(FOLDER_COLOR_PRESETS.map((p) => p.id));
    assert.equal(ids.size, 8);

    for (const preset of FOLDER_COLOR_PRESETS) {
      assert.match(preset.swatch, /^#[0-9a-f]{6}$/i);
      assert.match(preset.iconClass, /dark:/);
      assert.match(preset.tileClass, /dark:/);
      assert.equal(getFolderColorPreset(preset.id), preset);
    }

    assert.equal(getFolderColorPreset(null).id, 'amber');
    assert.equal(getFolderColorPreset(undefined).id, 'amber');
    assert.equal(getFolderColorPreset('inexistente').id, 'amber');
  });

  it('builds isolated storage keys for local HD and Google Drive folders', () => {
    assert.equal(makeLocalFolderColorKey('ws-1', 'Projetos/2026'), 'hd:ws-1::Projetos/2026');
    assert.equal(makeLocalFolderColorKey(undefined, 'Docs'), 'hd:default::Docs');
    assert.equal(makeDriveFolderColorKey('1AbCdEf'), 'gdrive:1AbCdEf');
    assert.notEqual(
      makeLocalFolderColorKey('default', '1AbCdEf'),
      makeDriveFolderColorKey('1AbCdEf')
    );
  });

  it('returns safe defaults when running outside a browser (window undefined)', () => {
    assert.deepEqual(readFolderColorMap(), {});
    assert.equal(readStoredExplorerZoom(), DEFAULT_EXPLORER_ZOOM);
  });
});

describe('folderVisuals: folder color persistence & cross-view sync', () => {
  let env: MockWindowEnv;

  beforeEach(() => {
    env = installMockWindow();
  });

  afterEach(() => {
    env.restore();
  });

  it('persists custom folder colors, omits default amber, and dispatches sync events', () => {
    const hdKey = makeLocalFolderColorKey('hd-main', 'Estudos');
    const driveKey = makeDriveFolderColorKey('drv-99');

    const afterBlue = saveFolderColor(hdKey, 'blue');
    assert.deepEqual(afterBlue, { [hdKey]: 'blue' });
    assert.deepEqual(readFolderColorMap(), { [hdKey]: 'blue' });
    assert.equal(env.dispatched.length, 1);
    assert.equal(env.dispatched[0].type, 'localdrive:folder-colors-changed');

    const afterViolet = saveFolderColor(driveKey, 'violet');
    assert.deepEqual(afterViolet, { [hdKey]: 'blue', [driveKey]: 'violet' });

    // Setting back to default ('amber') or null removes the entry cleanly
    const afterReset = saveFolderColor(hdKey, 'amber');
    assert.deepEqual(afterReset, { [driveKey]: 'violet' });

    const afterNull = saveFolderColor(driveKey, null);
    assert.deepEqual(afterNull, {});
  });

  it('sanitizes malformed or unknown values stored in localStorage', () => {
    env.store.set(
      'localdrive:folder-colors:v1',
      JSON.stringify({
        'hd:default::Ok': 'emerald',
        'hd:default::Invalid': 'neon-rainbow',
        'hd:default::Number': 123,
      })
    );
    assert.deepEqual(readFolderColorMap(), { 'hd:default::Ok': 'emerald' });

    env.store.set('localdrive:folder-colors:v1', '{not valid json');
    assert.deepEqual(readFolderColorMap(), {});
  });
});

describe('folderVisuals: explorer zoom clamping, persistence & responsive grids', () => {
  let env: MockWindowEnv;

  beforeEach(() => {
    env = installMockWindow();
  });

  afterEach(() => {
    env.restore();
  });

  it('clamps and rounds zoom levels strictly between 1 and 5', () => {
    assert.equal(MIN_EXPLORER_ZOOM, 1);
    assert.equal(MAX_EXPLORER_ZOOM, 5);
    assert.equal(DEFAULT_EXPLORER_ZOOM, 3);

    assert.equal(clampExplorerZoom(-10), 1);
    assert.equal(clampExplorerZoom(0), 1);
    assert.equal(clampExplorerZoom(1.4), 1);
    assert.equal(clampExplorerZoom(2.6), 3);
    assert.equal(clampExplorerZoom(5), 5);
    assert.equal(clampExplorerZoom(99), 5);

    const levels: ExplorerZoomLevel[] = [1, 2, 3, 4, 5];
    for (const level of levels) {
      assert.ok(EXPLORER_ZOOM_LABELS[level].length > 0);
    }
  });

  it('persists zoom level, handles corrupted values, and dispatches detail event', () => {
    // Mockup layout migration: medium icons until the layout key is set.
    assert.equal(readStoredExplorerZoom(), 3);
    env.store.set('localdrive:layout-mockup:v2', '1');
    assert.equal(readStoredExplorerZoom(), DEFAULT_EXPLORER_ZOOM);

    writeStoredExplorerZoom(5);
    assert.equal(readStoredExplorerZoom(), 5);
    assert.equal(env.dispatched.length, 1);
    assert.equal(env.dispatched[0].type, 'localdrive:explorer-zoom-changed');
    assert.equal(env.dispatched[0].detail, 5);

    env.store.set('localdrive:explorer-zoom-level:v1', '99');
    assert.equal(readStoredExplorerZoom(), 5);

    env.store.set('localdrive:explorer-zoom-level:v1', 'not-a-number');
    assert.equal(readStoredExplorerZoom(), DEFAULT_EXPLORER_ZOOM);
  });

  it('computes monotonically decreasing grid columns as zoom increases', () => {
    const widths = [320, 640, 1024, 1440, 2400];
    const levels: ExplorerZoomLevel[] = [1, 2, 3, 4, 5];

    for (const width of widths) {
      let prevCols = Infinity;
      for (const zoom of levels) {
        const cols = computeZoomGridCols(width, zoom);
        assert.ok(cols >= 1, `expected >= 1 col at width=${width}, zoom=${zoom}`);
        assert.ok(
          cols <= prevCols,
          `expected cols (${cols}) <= previous zoom cols (${prevCols}) at width=${width}`
        );
        prevCols = cols;
      }
    }

    // Caps on ultra-wide screens match 7 -> 6 -> 5 -> 4 -> 3
    assert.deepEqual(
      levels.map((z) => computeZoomGridCols(3000, z)),
      [7, 6, 5, 4, 3]
    );
    // Tiny viewport safely floors at 1 column
    assert.equal(computeZoomGridCols(100, 5), 1);
  });

  it('returns responsive Tailwind grid classes scaling xl columns from 7 down to 3', () => {
    const expectedXl = [7, 6, 5, 4, 3];
    ([1, 2, 3, 4, 5] as ExplorerZoomLevel[]).forEach((zoom, idx) => {
      const cls = getResponsiveGridColsClass(zoom);
      assert.match(cls, /\bgrid-cols-\d+\b/);
      assert.match(cls, new RegExp(`\\bxl:grid-cols-${expectedXl[idx]}\\b`));
    });
  });
});
