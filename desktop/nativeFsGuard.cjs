'use strict';
/**
 * Path-safety guard for the native FS bridge (desktop/main.cjs).
 *
 * Pure Node (no Electron) so it can be unit-tested: every path the renderer
 * asks the main process to touch must resolve — after following symlinks and
 * junctions with realpath — to somewhere inside a folder the user connected.
 * Lexical prefix checks alone are not enough: a symlink/junction inside a
 * connected folder can point anywhere on disk.
 */
const fs = require('node:fs');
const path = require('node:path');

const fsp = fs.promises;

function guardError(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

const DENIED = 'Acesso negado fora das pastas conectadas pelo usuário.';
const ROOT_PROTECTED = 'A pasta conectada não pode ser apagada nem renomeada por aqui.';

/** Path implementation for a platform name ('win32' comparisons fold case). */
function pathFor(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

function fold(p, platform) {
  return platform === 'win32' ? p.toLowerCase() : p;
}

/** True when `target` is `root` itself or lives underneath it (lexical). */
function isInside(target, root, platform = process.platform) {
  const impl = pathFor(platform);
  const t = fold(impl.resolve(String(target)), platform);
  const r = fold(impl.resolve(String(root)), platform);
  if (t === r) return true;
  const rel = impl.relative(r, t);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + impl.sep) && !impl.isAbsolute(rel);
}

function samePath(a, b, platform = process.platform) {
  const impl = pathFor(platform);
  return fold(impl.resolve(String(a)), platform) === fold(impl.resolve(String(b)), platform);
}

async function lstatOrNull(p) {
  try {
    return await fsp.lstat(p);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

/**
 * Resolves `target` against the connected `roots`, following symlinks.
 *
 * Options:
 * - mustExist: reject when the target does not exist.
 * - allowRoot: when false, refuse the connected root itself (remove/rename).
 * - followFinalSymlink: when false, a final symlink is treated as the item
 *   itself (its parent must be approved) instead of its destination — used
 *   for rename/remove sources and for destinations, where an existing link
 *   must count as "already exists", never be written through.
 *
 * For a not-yet-existing target, the nearest existing ancestor must resolve
 * inside a root; the returned path is built from that real ancestor, so a
 * symlinked component in the middle cannot smuggle the new file outside.
 *
 * Returns { path, root, isRoot, exists, isSymlink, missingParts,
 * existingAncestor }. `path` is the real path to operate on.
 */
async function resolveApprovedPath(target, roots, options = {}) {
  const { mustExist = true, allowRoot = true, followFinalSymlink = true } = options;
  if (typeof target !== 'string' || !target || target.length > 4096 || target.includes('\0') || !path.isAbsolute(target)) {
    throw guardError('Caminho nativo inválido.', 'EINVAL');
  }
  const lexical = path.resolve(target);

  const rootInfos = [];
  for (const root of Array.isArray(roots) ? roots : []) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) continue;
    const real = await fsp.realpath(root).catch(() => null);
    if (real) rootInfos.push({ lexical: path.resolve(root), real });
  }
  if (!rootInfos.length) throw guardError(DENIED, 'EACCES');

  // The renderer must address the item through a connected folder (its own
  // path or the folder's real path); a path that only lands inside after
  // following some outside symlink is not an approved address.
  const candidates = rootInfos.filter((r) => isInside(lexical, r.lexical) || isInside(lexical, r.real));
  if (!candidates.length) throw guardError(DENIED, 'EACCES');

  const isAnyRoot = (p) => rootInfos.some((r) => samePath(p, r.real) || samePath(p, r.lexical));
  if (!allowRoot && isAnyRoot(lexical)) throw guardError(ROOT_PROTECTED, 'EPERM');

  const lst = await lstatOrNull(lexical);
  if (lst) {
    const parentApprovedPath = async () => {
      const parentReal = await fsp.realpath(path.dirname(lexical)).catch(() => null);
      const cand = parentReal && candidates.find((r) => isInside(parentReal, r.real));
      if (!cand) throw guardError(DENIED, 'EACCES');
      return { path: path.join(parentReal, path.basename(lexical)), root: cand.real };
    };
    if (lst.isSymbolicLink() && !followFinalSymlink) {
      const approved = await parentApprovedPath();
      return { ...approved, isRoot: false, exists: true, isSymlink: true, missingParts: [], existingAncestor: path.dirname(approved.path) };
    }
    const real = await fsp.realpath(lexical).catch(() => null);
    if (!real) {
      // Broken symlink: the link itself is the item; operating on it (trash,
      // rename, "already exists" for a destination) never touches its target.
      if (lst.isSymbolicLink()) {
        const approved = await parentApprovedPath();
        return { ...approved, isRoot: false, exists: true, isSymlink: true, missingParts: [], existingAncestor: path.dirname(approved.path) };
      }
      throw guardError('O item não foi encontrado no disco.', 'ENOENT');
    }
    const cand = candidates.find((r) => isInside(real, r.real));
    if (!cand) throw guardError(DENIED, 'EACCES');
    const isRoot = rootInfos.some((r) => samePath(real, r.real));
    if (isRoot && !allowRoot) throw guardError(ROOT_PROTECTED, 'EPERM');
    return { path: real, root: cand.real, isRoot, exists: true, isSymlink: lst.isSymbolicLink(), missingParts: [], existingAncestor: real };
  }

  if (mustExist) throw guardError('O item não foi encontrado no disco.', 'ENOENT');

  // New item: walk up to the nearest existing ancestor and require ITS real
  // path to be inside a root (catches symlinked middle components).
  const missingParts = [];
  let ancestor = lexical;
  let ancestorStat = null;
  for (;;) {
    ancestorStat = await lstatOrNull(ancestor);
    if (ancestorStat) break;
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    missingParts.unshift(path.basename(ancestor));
    ancestor = parent;
  }
  if (!ancestorStat) throw guardError(DENIED, 'EACCES');
  const ancestorReal = await fsp.realpath(ancestor).catch(() => null);
  const cand = ancestorReal && candidates.find((r) => isInside(ancestorReal, r.real));
  if (!cand) throw guardError(DENIED, 'EACCES');
  const ancestorRealStat = await fsp.stat(ancestorReal).catch(() => null);
  if (!ancestorRealStat || !ancestorRealStat.isDirectory()) {
    throw guardError('Uma parte do caminho não é uma pasta.', 'ENOTDIR');
  }
  const finalPath = path.join(ancestorReal, ...missingParts);
  if (!isInside(finalPath, cand.real)) throw guardError(DENIED, 'EACCES');
  const isRoot = rootInfos.some((r) => samePath(finalPath, r.real));
  if (isRoot && !allowRoot) throw guardError(ROOT_PROTECTED, 'EPERM');
  return { path: finalPath, root: cand.real, isRoot, exists: false, isSymlink: false, missingParts, existingAncestor: ancestorReal };
}

/**
 * Creates `target` (and any missing parents) inside an approved root,
 * one segment at a time, re-validating each segment so a symlink planted
 * in the middle (or swapped in between) cannot redirect creation outside.
 * Returns the real directory path. Existing directory is fine; an existing
 * file (or a symlink pointing outside) is an error.
 */
async function ensureApprovedDirectory(target, roots) {
  const approved = await resolveApprovedPath(target, roots, { mustExist: false, allowRoot: true });
  if (approved.exists) {
    const st = await fsp.stat(approved.path).catch(() => null);
    if (!st || !st.isDirectory()) throw guardError('Já existe um arquivo com esse nome.', 'EEXIST');
    return approved.path;
  }
  let current = approved.existingAncestor;
  for (const part of approved.missingParts) {
    const next = path.join(current, part);
    try {
      await fsp.mkdir(next);
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
      // Someone created it meanwhile: only accept a real directory inside.
      const lst = await fsp.lstat(next);
      if (lst.isSymbolicLink() || !lst.isDirectory()) throw guardError('Já existe um item com esse nome.', 'EEXIST');
    }
    const lst = await fsp.lstat(next);
    if (lst.isSymbolicLink() || !lst.isDirectory()) throw guardError(DENIED, 'EACCES');
    const real = await fsp.realpath(next);
    if (!isInside(real, approved.root)) throw guardError(DENIED, 'EACCES');
    current = real;
  }
  return current;
}

/** Runs `fn` over items with at most `limit` in flight, preserving order. */
async function mapWithConcurrency(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

const LIST_DIR_LIMIT = 20000;
const LIST_DIR_CONCURRENCY = 32;

/**
 * Lists a directory without following symlinks: a link is reported as a
 * file with isSymlink, never as the directory/file it points to (which may
 * be outside the connected folder). Stats run with bounded concurrency and
 * the entry count is capped instead of building an unbounded IPC payload.
 */
async function listDirectory(dirReal, options = {}) {
  const limit = options.limit ?? LIST_DIR_LIMIT;
  const concurrency = options.concurrency ?? LIST_DIR_CONCURRENCY;
  const dirents = await fsp.readdir(dirReal, { withFileTypes: true });
  if (dirents.length > limit) {
    throw guardError(`Esta pasta tem mais de ${limit} itens e não pode ser listada de uma vez.`, 'E2BIG');
  }
  return mapWithConcurrency(dirents, concurrency, async (d) => {
    let size = 0;
    let lastModified = 0;
    let createdAt = 0;
    let isDirectory = d.isDirectory();
    let isSymlink = d.isSymbolicLink();
    try {
      const st = await fsp.lstat(path.join(dirReal, d.name));
      isSymlink = st.isSymbolicLink();
      isDirectory = !isSymlink && st.isDirectory();
      size = st.isFile() ? st.size : 0;
      lastModified = Math.floor(st.mtimeMs);
      createdAt = Math.floor(st.birthtimeMs) || 0;
    } catch {
      // Unreadable/locked item — still return its name.
    }
    return { name: d.name, kind: isDirectory ? 'directory' : 'file', size, lastModified, createdAt, isSymlink };
  });
}

// ---- Archive extraction ----------------------------------------------------

const ARCHIVE_EXTENSIONS = ['.zip', '.rar', '.7z', '.tar', '.tgz', '.tar.gz'];

/** The archive extension the UI promises to extract, or '' when unsupported. */
function archiveExtension(fileName) {
  const lower = String(fileName).toLowerCase();
  if (lower.endsWith('.tar.gz')) return '.tar.gz';
  const ext = path.extname(lower);
  return ARCHIVE_EXTENSIONS.includes(ext) ? ext : '';
}

/**
 * Validates one archive entry name. Returns the normalized relative path
 * ('a/b.txt'; '' for the archive root entry such as './'), or null when the
 * entry is unsafe: absolute, UNC, drive-letter, '..' segment, Windows
 * alternate-stream ':' or control characters.
 */
function validateArchiveEntry(name) {
  if (typeof name !== 'string' || !name || name.includes('\0') || /[\u0000-\u001f]/.test(name)) return null;
  if (/^[a-zA-Z]:/.test(name)) return null;
  if (name.startsWith('/') || name.startsWith('\\')) return null;
  const parts = [];
  for (const part of name.split(/[\\/]+/)) {
    if (part === '' || part === '.') continue;
    if (part === '..' || part.includes(':')) return null;
    parts.push(part);
  }
  return parts.join('/');
}

/** Validates a whole listing; returns { ok, entries, invalid }. */
function validateArchiveEntries(names) {
  const entries = [];
  const invalid = [];
  for (const name of names) {
    const normalized = validateArchiveEntry(name);
    if (normalized === null) invalid.push(name);
    else if (normalized !== '') entries.push(normalized);
  }
  return { ok: invalid.length === 0, entries, invalid };
}

/** `tar -tf` output: one entry name per line. */
function parseTarList(stdout) {
  return String(stdout).split(/\r?\n/).filter((line) => line.length > 0);
}

/**
 * `tar -tvf` output: the first character of each line is the entry type
 * ('l' symlink, 'h' hard link). Link entries are refused before extracting,
 * so a link followed by a file "through" it can never write outside the
 * temporary extraction folder.
 */
function parseTarVerbose(stdout) {
  const lines = String(stdout).split(/\r?\n/).filter((line) => line.length > 0);
  const types = lines.map((line) => line[0]);
  return { count: lines.length, hasLink: types.some((t) => t === 'l' || t === 'h') };
}

/** `7z l -slt` output: technical blocks of "Key = Value" after the divider. */
function parse7zList(stdout) {
  const text = String(stdout);
  const divider = text.indexOf('----------');
  const body = divider >= 0 ? text.slice(divider + '----------'.length) : text;
  const entries = [];
  let hasLink = false;
  for (const block of body.split(/\r?\n\r?\n/)) {
    const fields = {};
    for (const line of block.split(/\r?\n/)) {
      const m = line.match(/^([^=]+?)\s*=\s*(.*)$/);
      if (m) fields[m[1].trim()] = m[2].trim();
    }
    if (!fields.Path) continue;
    entries.push(fields.Path);
    const attrs = fields.Attributes || '';
    if (
      fields['Symbolic Link'] === '+' ||
      fields['Hard Link'] === '+' ||
      /(^|\s)l[rwx-]{9}(\s|$)/.test(attrs) ||
      /^l[rwx-]{9}$/.test(fields.Mode || '')
    ) {
      hasLink = true;
    }
  }
  return { entries, hasLink };
}

/** `unrar lb` output: bare entry names, one per line. */
function parseUnrarList(stdout) {
  return String(stdout).split(/\r?\n/).filter((line) => line.length > 0);
}

/** `unrar lt` output: blocks with "Name:" / "Type:" lines. */
function parseUnrarTechnical(stdout) {
  const entries = [];
  let hasLink = false;
  for (const line of String(stdout).split(/\r?\n/)) {
    const name = line.match(/^\s*Name:\s*(.+)$/);
    if (name) entries.push(name[1].trim());
    const type = line.match(/^\s*Type:\s*(.+)$/);
    if (type && /link/i.test(type[1])) hasLink = true;
  }
  return { entries, hasLink };
}

const EXTRACT_ENTRY_LIMIT = 100000;

/**
 * Walks an extracted tree (still in its temporary folder) and refuses
 * symlinks/junctions and special files, so nothing that could point
 * outside is ever moved into the destination. Returns entries sorted
 * parents-first: [{ rel, isDirectory }] with '/' separators.
 */
async function validateExtractedTree(dir, options = {}) {
  const limit = options.limit ?? EXTRACT_ENTRY_LIMIT;
  const entries = [];
  const stack = [''];
  while (stack.length) {
    const relDir = stack.pop();
    const absDir = relDir ? path.join(dir, ...relDir.split('/')) : dir;
    const dirents = await fsp.readdir(absDir, { withFileTypes: true });
    for (const d of dirents) {
      const rel = relDir ? `${relDir}/${d.name}` : d.name;
      const st = await fsp.lstat(path.join(absDir, d.name));
      if (st.isSymbolicLink()) {
        throw guardError(`O arquivo compactado contém um link, que não é extraído por segurança: ${rel}`, 'UNSAFE_ARCHIVE');
      }
      if (!st.isDirectory() && !st.isFile()) {
        throw guardError(`O arquivo compactado contém um item especial, que não é extraído por segurança: ${rel}`, 'UNSAFE_ARCHIVE');
      }
      entries.push({ rel, isDirectory: st.isDirectory() });
      if (entries.length > limit) {
        throw guardError(`O arquivo compactado tem mais de ${limit} itens.`, 'E2BIG');
      }
      if (st.isDirectory()) stack.push(rel);
    }
  }
  entries.sort((a, b) => a.rel.split('/').length - b.rel.split('/').length || a.rel.localeCompare(b.rel));
  return entries;
}

/**
 * Destination paths that extraction would overwrite. An existing directory
 * is fine when the entry is also a directory (merge); anything else —
 * including a symlink in the way — is a conflict.
 */
async function findExtractConflicts(destDir, entries) {
  const checked = await mapWithConcurrency(entries, LIST_DIR_CONCURRENCY, async (entry) => {
    const dest = path.join(destDir, ...entry.rel.split('/'));
    const st = await lstatOrNull(dest);
    if (!st) return null;
    if (entry.isDirectory && st.isDirectory() && !st.isSymbolicLink()) return null;
    return entry.rel;
  });
  return checked.filter(Boolean);
}

/**
 * Moves a validated extracted tree into the destination without ever
 * overwriting: files move by hard link (fails if the name appeared since
 * the conflict check) with an exclusive-copy fallback for filesystems
 * without links (FAT/exFAT drives).
 */
async function moveExtractedTree(tempDir, destDir, entries) {
  let moved = 0;
  for (const entry of entries) {
    const src = path.join(tempDir, ...entry.rel.split('/'));
    const dest = path.join(destDir, ...entry.rel.split('/'));
    if (entry.isDirectory) {
      try {
        await fsp.mkdir(dest);
      } catch (err) {
        if (!err || err.code !== 'EEXIST') throw err;
        const st = await fsp.lstat(dest);
        if (st.isSymbolicLink() || !st.isDirectory()) {
          throw guardError(`Já existe um item com esse nome: ${entry.rel}`, 'EEXIST');
        }
      }
      continue;
    }
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    try {
      await fsp.link(src, dest);
      await fsp.unlink(src);
    } catch (err) {
      if (err && err.code === 'EEXIST') throw guardError(`Já existe um arquivo com esse nome: ${entry.rel}`, 'EEXIST');
      await fsp.copyFile(src, dest, fs.constants.COPYFILE_EXCL);
      await fsp.unlink(src);
    }
    moved++;
  }
  return moved;
}

/**
 * Turns an extractor failure (7-Zip/UnRAR/tar stderr) into a clear message
 * for the user: password-protected, missing multipart volume, corrupt or
 * truncated archive — instead of raw tool output. Returns null when the
 * failure is not recognisable (caller keeps the original message).
 */
/** True when an extractor failed because the password is missing or wrong. */
function isPasswordError(message) {
  return /password|passphrase|encrypted|senha/i.test(String(message || ''));
}

/** Hides the password in text coming from an extractor (it can echo the command line). */
function redactPassword(text, password) {
  return password ? String(text || '').split(password).join('***') : String(text || '');
}

/**
 * Command arguments per extractor. The password switch is always present, so a
 * protected archive fails right away instead of waiting for typed input.
 */
function archiveToolArgs(tool, src, outDir, password = '') {
  if (tool === '7z') {
    return {
      list: ['l', '-slt', '-y', `-p${password}`, src],
      extract: ['x', src, `-o${outDir}`, '-y', '-bso0', '-bsp0', `-p${password}`],
    };
  }
  if (tool === 'unrar') {
    const pw = password ? `-p${password}` : '-p-';
    return {
      listTechnical: ['lt', '-y', pw, src],
      list: ['lb', '-y', pw, src],
      extract: ['x', '-o+', '-idq', pw, src, outDir + path.sep],
    };
  }
  return {
    list: ['-tf', src],
    listVerbose: ['-tvf', src],
    extract: [...(password ? ['--passphrase', password] : []), '-xf', src, '-C', outDir],
  };
}

function describeArchiveError(message, fileName = '') {
  const text = String(message || '');
  const lower = text.toLowerCase();
  if (isPasswordError(lower)) {
    return 'Este arquivo compactado é protegido por senha, ou a senha informada está errada.';
  }
  if (/cannot find volume|missing volume|next volume|part\d+\.rar|volume.*not found/.test(lower) || (/\.part\d+\.rar$/i.test(fileName) && /cannot open|no such file|not found/.test(lower))) {
    return 'Falta uma parte deste RAR multipart. Mantenha todas as partes (.part1.rar, .part2.rar...) na mesma pasta, com os nomes originais, e extraia a partir da primeira.';
  }
  if (/unexpected end|truncated|corrupt|damaged|crc failed|checksum|invalid header|headers error|data error|archive is corrupted/.test(lower)) {
    return 'Este arquivo compactado parece corrompido ou incompleto (o download pode ter sido interrompido). Baixe de novo e tente outra vez.';
  }
  return null;
}

module.exports = {
  ARCHIVE_EXTENSIONS,
  EXTRACT_ENTRY_LIMIT,
  LIST_DIR_CONCURRENCY,
  LIST_DIR_LIMIT,
  archiveExtension,
  archiveToolArgs,
  isPasswordError,
  redactPassword,
  ensureApprovedDirectory,
  findExtractConflicts,
  isInside,
  listDirectory,
  mapWithConcurrency,
  moveExtractedTree,
  parse7zList,
  parseTarList,
  parseTarVerbose,
  parseUnrarList,
  parseUnrarTechnical,
  resolveApprovedPath,
  samePath,
  validateArchiveEntries,
  validateArchiveEntry,
  validateExtractedTree,
  describeArchiveError,
};
