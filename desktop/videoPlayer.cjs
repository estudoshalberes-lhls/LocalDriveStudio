/**
 * The player window of the installed app: mpv (shipped with the program) reads
 * the video straight from the disk, so nothing is converted or prepared first.
 * The app talks to it through mpv's JSON IPC to know where the person stopped.
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const KEY_NAMES = {
  Escape: 'ESC', ' ': 'SPACE', '#': 'SHARP', Enter: 'ENTER', Backspace: 'BS', Tab: 'TAB',
  ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', ArrowUp: 'UP', ArrowDown: 'DOWN',
  PageUp: 'PGUP', PageDown: 'PGDWN', Home: 'HOME', End: 'END',
};
const BUTTONS = ['MBTN_LEFT', 'MBTN_MID', 'MBTN_RIGHT'];

/**
 * What the window over the video saw (mouse, wheel, key) as an mpv command, or
 * null. Only input can come out of it, never a command of the page's choosing.
 */
function inputCommand(event) {
  switch (event?.type) {
    case 'move':
      return Number.isFinite(event.x) && Number.isFinite(event.y) ? ['mouse', Math.round(event.x), Math.round(event.y)] : null;
    case 'down':
    case 'up':
      return BUTTONS[event.button] ? [event.type === 'down' ? 'keydown' : 'keyup', BUTTONS[event.button]] : null;
    case 'wheel':
      return event.deltaY ? ['keypress', event.deltaY < 0 ? 'WHEEL_UP' : 'WHEEL_DOWN'] : null;
    case 'key': {
      const name = Object.hasOwn(KEY_NAMES, event.key) ? KEY_NAMES[event.key] : null;
      const printable = typeof event.key === 'string' && [...event.key].length === 1;
      if (!name && !printable) return null;
      // Shift is already part of a printable character.
      const mods = [event.ctrl && 'Ctrl', event.alt && 'Alt', event.shift && !printable && 'Shift'].filter(Boolean);
      return ['keypress', [...mods, name ?? event.key].join('+')];
    }
    default:
      return null;
  }
}

/** Windows refuses command lines longer than 32 767 characters. */
const COMMAND_LINE_BUDGET = 24_000;

const isFile = (file) => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

/** Where mpv is: shipped next to the app, staged for tests, or (not on Windows) installed. */
function findMpv({ env, resourcesPath, appDir, platform }) {
  const exe = platform === 'win32' ? 'mpv.exe' : 'mpv';
  const candidates = [
    env.LOCALDRIVE_MPV,
    resourcesPath && path.join(resourcesPath, 'mpv', exe),
    appDir && path.join(appDir, '..', 'desktop-app-mpv', exe),
  ];
  if (platform !== 'win32') candidates.push(...String(env.PATH || '').split(path.delimiter).map((d) => d && path.join(d, exe)));
  return candidates.find((c) => c && isFile(c)) || '';
}

/** The chosen video and as many neighbours as fit on the command line. */
function playlistWindow(files, index) {
  const cost = (file) => file.path.length + 3 + (file.start > 0 ? 30 : 0);
  let from = index;
  let to = index;
  let used = cost(files[index]);
  for (let grew = true; grew; ) {
    grew = false;
    if (to + 1 < files.length && used + cost(files[to + 1]) <= COMMAND_LINE_BUDGET) {
      used += cost(files[++to]);
      grew = true;
    }
    if (from > 0 && used + cost(files[from - 1]) <= COMMAND_LINE_BUDGET) {
      used += cost(files[--from]);
      grew = true;
    }
  }
  return { files: files.slice(from, to + 1), index: index - from, offset: from };
}

/** `files` are absolute paths, so none of them can be taken for an option. */
function playerArgs({ files, index, ipcPath, configDir, extraArgs = [], wid = '' }) {
  return [
    // Inside the program's window: mpv draws there and shows its own close button.
    ...(wid ? [`--wid=${wid}`, '--no-border', '--script-opts=osc-windowcontrols=yes'] : []),
    '--no-terminal',
    '--force-window=immediate',
    `--config-dir=${configDir}`,
    `--input-ipc-server=${ipcPath}`,
    '--ytdl=no',
    '--hwdec=auto-safe',
    '--sub-auto=fuzzy',
    '--slang=por,pt-BR,pt,eng',
    '--autofit-larger=90%x90%',
    '--title=${filename} - LocalDrive Studio',
    `--playlist-start=${index}`,
    ...extraArgs,
    ...files.flatMap((file) => (file.start > 0 ? ['--{', `--start=${file.start}`, file.path, '--}'] : [file.path])),
  ];
}

function createVideoPlayer({ mpvPath, configDir, extraArgs = [], onProgress = () => {}, onClose = () => {}, onFullscreen = () => {} }) {
  let session = null;
  let count = 0;

  const report = (s) => {
    const { index, position, duration } = s.now;
    if (index < 0 || !(duration > 0)) return;
    s.reported = position;
    onProgress({ tag: s.tag, index: index + s.offset, position, duration });
  };

  const send = (s, command) =>
    new Promise((resolve) => {
      if (!s.socket || s.socket.destroyed) return resolve(undefined);
      const id = ++s.requests;
      const timer = setTimeout(() => s.replies.delete(id) && resolve(undefined), 3000);
      s.replies.set(id, (data) => {
        clearTimeout(timer);
        resolve(data);
      });
      s.socket.write(`${JSON.stringify({ command, request_id: id })}\n`);
    });

  function receive(s, message) {
    if (message.request_id && s.replies.has(message.request_id)) {
      s.replies.get(message.request_id)(message.data);
      s.replies.delete(message.request_id);
      return;
    }
    if (message.event === 'property-change') {
      const value = message.data;
      if (message.name === 'playlist-pos' && typeof value === 'number' && value !== s.now.index) {
        report(s);
        s.now = { index: value, position: 0, duration: 0 };
        s.reported = -Infinity;
      } else if (message.name === 'duration' && value > 0) {
        s.now.duration = value;
        report(s);
      } else if (message.name === 'time-pos' && typeof value === 'number') {
        s.now.position = value;
        if (Math.abs(value - s.reported) >= 4) report(s);
      } else if (message.name === 'fullscreen') {
        onFullscreen(value === true);
      } else if (message.name === 'pause' && value === true) {
        report(s);
      }
    } else if (message.event === 'file-loaded') {
      // Two videos of the same length in a row send no "duration changed".
      void send(s, ['get_property', 'duration']).then((duration) => {
        if (duration > 0) s.now.duration = duration;
        report(s);
      });
    } else if (message.event === 'end-file' && message.reason === 'eof') {
      s.now.position = s.now.duration;
      report(s);
    }
  }

  function connect(s, ipcPath, tries = 0) {
    if (s.ended) return;
    const socket = net.connect(ipcPath);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.once('connect', () => {
      s.socket = socket;
      ['playlist-pos', 'duration', 'time-pos', 'pause', 'fullscreen'].forEach((name, i) => void send(s, ['observe_property', i + 1, name]));
    });
    socket.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        try {
          receive(s, JSON.parse(line));
        } catch {
          // Not a message from mpv.
        }
      }
    });
    // mpv takes a moment to open the pipe.
    socket.on('error', () => {
      if (!s.socket && tries < 100) setTimeout(() => connect(s, ipcPath, tries + 1), 100);
    });
  }

  async function close() {
    const s = session;
    if (!s) return;
    report(s);
    void send(s, ['quit']);
    const timer = setTimeout(() => s.child.kill(), 3000);
    await s.exited;
    clearTimeout(timer);
  }

  /** Opens `files` ({path, start?}) at `index`; a video already open gives way. */
  async function open(files, index, tag = '', { wid = '' } = {}) {
    await close();
    fs.mkdirSync(configDir, { recursive: true });
    const inputConf = path.join(configDir, 'input.conf');
    fs.writeFileSync(inputConf, 'MBTN_LEFT cycle pause\nESC quit\n');
    const name = `localdrive-mpv-${process.pid}-${++count}`;
    const ipcPath = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), `${name}.sock`);
    const cut = playlistWindow(files, index);
    const child = spawn(mpvPath, playerArgs({ files: cut.files, index: cut.index, ipcPath, configDir, extraArgs, wid }), { stdio: 'ignore' });
    const s = { child, tag, offset: cut.offset, socket: null, ended: false, requests: 0, replies: new Map(), reported: -Infinity, now: { index: -1, position: 0, duration: 0 } };
    s.exited = new Promise((resolve) => {
      const end = () => {
        if (s.ended) return;
        report(s);
        s.ended = true;
        s.socket?.destroy();
        if (process.platform !== 'win32') fs.rmSync(ipcPath, { force: true });
        if (session === s) session = null;
        onClose();
        resolve();
      };
      child.once('exit', end);
      child.once('error', end);
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    session = s;
    connect(s, ipcPath);
  }

  return {
    open,
    close,
    /** For when the program itself is closing and cannot wait. */
    kill: () => session?.child.kill(),
    isOpen: () => session !== null,
    command: (command) => (session ? send(session, command) : Promise.resolve(undefined)),
  };
}

module.exports = { inputCommand, findMpv, playlistWindow, playerArgs, createVideoPlayer };
