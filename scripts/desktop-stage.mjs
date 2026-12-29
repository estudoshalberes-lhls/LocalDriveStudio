/**
 * Prepares desktop-app/, the folder electron-builder packages:
 *   main.cjs     Electron entry (from desktop/)
 *   server.mjs   server.ts bundled into one file (production mode)
 *   dist/        the built web app (run `vite build` first)
 *   node_modules sharp (images), the updater and FFmpeg (videos) for the target OS
 * and, for Windows, desktop-app-mpv/: the player window (mpv), shipped beside
 * the app as resources/mpv.
 *
 * Usage: node scripts/desktop-stage.mjs [--platform=win32|darwin] [--arch=x64|arm64]
 */
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'desktop-app');
const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const platform = arg('platform', process.platform);
const arch = arg('arch', process.arch);

const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  console.error('dist/ não encontrado: rode "npm run build" antes.');
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// 1. Server in one ESM file. Native/optional modules stay outside the bundle.
await build({
  entryPoints: [path.join(root, 'server.ts')],
  outfile: path.join(out, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['sharp', 'vite', 'fsevents', 'lightningcss', '@tailwindcss/*', 'rolldown', 'bufferutil', 'utf-8-validate'],
  banner: {
    js: "import { createRequire as __ldCreateRequire } from 'node:module'; const require = __ldCreateRequire(import.meta.url);",
  },
  legalComments: 'none',
  logLevel: 'warning',
});

// 2. Web app and Electron entry.
fs.cpSync(path.join(root, 'dist'), path.join(out, 'dist'), { recursive: true });
fs.copyFileSync(path.join(root, 'desktop', 'main.cjs'), path.join(out, 'main.cjs'));
fs.copyFileSync(path.join(root, 'desktop', 'nativeFsGuard.cjs'), path.join(out, 'nativeFsGuard.cjs'));
fs.copyFileSync(path.join(root, 'desktop', 'copyProgress.cjs'), path.join(out, 'copyProgress.cjs'));
fs.copyFileSync(path.join(root, 'desktop', 'googleOAuthConfig.cjs'), path.join(out, 'googleOAuthConfig.cjs'));
fs.copyFileSync(path.join(root, 'desktop', 'updatePolicy.cjs'), path.join(out, 'updatePolicy.cjs'));
fs.copyFileSync(path.join(root, 'desktop', 'trayPolicy.cjs'), path.join(out, 'trayPolicy.cjs'));
fs.copyFileSync(path.join(root, 'desktop', 'videoPlayer.cjs'), path.join(out, 'videoPlayer.cjs'));
fs.copyFileSync(path.join(root, 'desktop', 'preload.cjs'), path.join(out, 'preload.cjs'));
fs.copyFileSync(path.join(root, 'desktop', 'playerInput.cjs'), path.join(out, 'playerInput.cjs'));
fs.copyFileSync(path.join(root, 'desktop', 'icon.png'), path.join(out, 'icon.png'));

// 2b. Google Drive OAuth credentials for the installed app, when the build
// environment provides them (CI secrets GOOGLE_OAUTH_CLIENT_ID/SECRET).
// This is a Desktop-type OAuth client: its "secret" ships inside the
// installer by Google's installed-app model and is not confidential; the
// per-install session secret is generated on the user's machine instead
// (desktop/googleOAuthConfig.cjs). Without the variables the build proceeds
// normally and the Drive login stays unconfigured in the packaged app.
const googleClientId = (process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
const googleClientSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
if (googleClientId && googleClientSecret) {
  fs.writeFileSync(
    path.join(out, 'google-oauth.json'),
    JSON.stringify({ clientId: googleClientId, clientSecret: googleClientSecret }, null, 2)
  );
  console.log('Credenciais do Google Drive embutidas no app (google-oauth.json).');
} else if (googleClientId || googleClientSecret) {
  console.warn(
    'Aviso: só uma de GOOGLE_OAUTH_CLIENT_ID/GOOGLE_OAUTH_CLIENT_SECRET foi definida; o login do Drive não será embutido.'
  );
} else {
  console.log('Sem GOOGLE_OAUTH_CLIENT_ID/SECRET: app gerado sem login persistente do Drive.');
}

// 3. Minimal package.json for the packaged app.
// DESKTOP_VERSION (set by the release workflow) wins over package.json.
const version = (process.env.DESKTOP_VERSION || '').replace(/^v/, '') || rootPkg.desktopVersion || (rootPkg.version === '0.0.0' ? '1.0.0' : rootPkg.version);
if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new Error(`Versão inválida: ${version}`);
const sharpVersion = rootPkg.dependencies.sharp;
fs.writeFileSync(
  path.join(out, 'package.json'),
  JSON.stringify(
    {
      name: 'localdrive-studio',
      productName: 'LocalDrive Studio',
      version,
      description: 'Gerenciador e editor de arquivos local, sem nuvem.',
      author: 'LocalDrive Studio',
      main: 'main.cjs',
      type: 'commonjs',
      dependencies: {
        sharp: sharpVersion,
        'electron-updater': rootPkg.devDependencies['electron-updater'],
        // GPL build of FFmpeg, run as a separate program; its licence ships next to it.
        'ffmpeg-static': '5.3.0',
      },
    },
    null,
    2
  )
);

// 4. sharp with the prebuilt binary for the target system.
console.log(`Instalando sharp, FFmpeg e o atualizador para ${platform}-${arch}...`);
// ffmpeg-static downloads the program for the system named here, not this one.
const targetEnv = { ...process.env, npm_config_platform: platform, npm_config_arch: arch };
execFileSync(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['install', '--omit=dev', '--no-package-lock', '--no-audit', '--no-fund', `--os=${platform}`, `--cpu=${arch}`],
  { cwd: out, stdio: 'inherit', shell: process.platform === 'win32', env: targetEnv }
);
// Run its download step directly too: some npm versions skip install scripts.
execFileSync(process.execPath, ['install.js'], {
  cwd: path.join(out, 'node_modules', 'ffmpeg-static'),
  stdio: 'inherit',
  env: targetEnv,
});
const ffmpeg = path.join(out, 'node_modules', 'ffmpeg-static', platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
if (!fs.existsSync(ffmpeg)) throw new Error(`FFmpeg não foi baixado: ${ffmpeg}`);

// 5. The player window: mpv, from its official Windows builds (the ones
// mpv.io points to). Version and checksum are fixed here; the file is only
// used if it is exactly that one.
const MPV = {
  url: 'https://sourceforge.net/projects/mpv-player-windows/files/64bit/mpv-x86_64-20261108-git-55d3feb45c.7z/download',
  sha256: '465faafbf90527421ccc304870f02e59f3f47d3361a6f526ef95f40f8f2c2459',
};
const mpvOut = path.join(root, 'desktop-app-mpv');
const marker = path.join(mpvOut, 'versao.txt');
if (platform === 'win32' && !(fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === MPV.sha256)) {
  console.log('Baixando o player (mpv)...');
  let bytes;
  for (let attempt = 1; !bytes; attempt++) {
    try {
      // SourceForge answers a browser with a waiting page instead of the file.
      const res = await fetch(MPV.url, { headers: { 'user-agent': 'curl/8' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const got = Buffer.from(await res.arrayBuffer());
      const sum = crypto.createHash('sha256').update(got).digest('hex');
      if (sum !== MPV.sha256) throw new Error(`arquivo diferente do esperado (${sum})`);
      bytes = got;
    } catch (error) {
      if (attempt >= 4) throw new Error(`Não foi possível baixar o mpv: ${error.message}`);
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
  fs.rmSync(mpvOut, { recursive: true, force: true });
  fs.mkdirSync(mpvOut, { recursive: true });
  const archive = path.join(mpvOut, 'mpv.7z');
  fs.writeFileSync(archive, bytes);
  execFileSync('7z', ['e', '-y', `-o${mpvOut}`, archive, 'mpv.exe', 'd3dcompiler_43.dll'], { stdio: 'ignore' });
  fs.rmSync(archive);
  if (!fs.existsSync(path.join(mpvOut, 'mpv.exe'))) throw new Error('mpv.exe não está no arquivo baixado.');
  // mpv is GPL: its licence and where its source is go with it.
  fs.copyFileSync(path.join(root, 'desktop', 'mpv-LICENCA.txt'), path.join(mpvOut, 'LICENCA.txt'));
  fs.writeFileSync(marker, MPV.sha256);
}

console.log(`desktop-app/ pronto (versão ${version}, ${platform}-${arch}).`);
