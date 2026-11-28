import * as yaml from 'js-yaml';

export interface TreeNodeData {
  id: string;
  key: string;
  path: string;
  valueType:
    | 'object'
    | 'array'
    | 'element'
    | 'string'
    | 'number'
    | 'boolean'
    | 'null';
  displayValue?: string;
  attributes?: [string, string][];
  children?: TreeNodeData[];
}

export function buildValueTreeNode(
  key: string,
  val: unknown,
  path: string
): TreeNodeData {
  if (val === null || val === undefined) {
    return {
      id: path,
      key,
      path,
      valueType: 'null',
      displayValue: val === undefined ? 'undefined' : 'null',
    };
  }
  if (Array.isArray(val)) {
    return {
      id: path,
      key,
      path,
      valueType: 'array',
      children: val.map((item, idx) =>
        buildValueTreeNode(`[${idx}]`, item, `${path}[${idx}]`)
      ),
    };
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>);
    return {
      id: path,
      key,
      path,
      valueType: 'object',
      children: entries.map(([k, v]) =>
        buildValueTreeNode(k, v, path ? `${path}.${k}` : k)
      ),
    };
  }
  const valueType =
    typeof val === 'number'
      ? 'number'
      : typeof val === 'boolean'
        ? 'boolean'
        : 'string';
  return {
    id: path,
    key,
    path,
    valueType,
    displayValue: typeof val === 'string' ? val : String(val),
  };
}

export function parseJsonOrYamlTree(
  ext: string,
  text: string
): { root: TreeNodeData | null; error: string | null } {
  try {
    if (ext === 'json') {
      const parsed = JSON.parse(text);
      return { root: buildValueTreeNode('root', parsed, '$'), error: null };
    }
    if (ext === 'yaml' || ext === 'yml') {
      const parsed = yaml.load(text);
      return { root: buildValueTreeNode('root', parsed, '$'), error: null };
    }
    return { root: null, error: 'Formato não suportado neste parser.' };
  } catch (err) {
    return {
      root: null,
      error: err instanceof Error ? err.message : 'Erro de sintaxe ao interpretar.',
    };
  }
}
