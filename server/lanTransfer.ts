import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Express as ExpressApp, NextFunction, Request, Response } from 'express';
import multer from 'multer';
import {
  contentDispositionAttachment,
  escapeHtml,
  formatTransferSize,
  isLocalNetworkPeer,
  isLoopbackAddress,
  listLanAddresses,
  sanitizeTransferName,
} from './lanUtils.ts';

/**
 * Local-network file transfer between this computer and a phone/tablet on
 * the same Wi-Fi. The computer's own LocalDrive server is the only hop:
 * a QR code points the phone's camera at http://<lan-ip>:<port>/lan/...,
 * files are kept in a temp folder for a short time and then deleted.
 *
 * - Sessions are created and read only from this computer (loopback).
 * - Phone pages accept only loopback or private-network peers.
 * - Every session has a 128-bit random token and expires (15 min default).
 */

type SessionKind = 'share' | 'inbox';

interface TransferFile {
  id: string;
  name: string;
  size: number;
  mime: string;
  diskPath: string;
  addedAt: number;
}

interface TransferSession {
  token: string;
  kind: SessionKind;
  dir: string;
  createdAt: number;
  expiresAt: number;
  files: TransferFile[];
}

export interface LanTransferOptions {
  /** Root for session folders (default: OS temp dir). */
  root?: string;
  ttlMs?: number;
  maxFileBytes?: number;
  maxFilesPerSession?: number;
  maxSessions?: number;
  /** Which remote peers may open the phone pages (default: loopback + private ranges). */
  isAllowedPeer?: (address: string | undefined) => boolean;
  /** Which callers may create/read sessions (default: loopback only). */
  isTrustedCaller?: (address: string | undefined) => boolean;
  /** Advertised host override (env LOCALDRIVE_LAN_HOST). */
  advertisedHost?: string;
}

const TOKEN_RE = /^[a-f0-9]{32}$/;
const FILE_ID_RE = /^[a-f0-9]{16}$/;

export function registerLanTransfer(app: ExpressApp, options: LanTransferOptions = {}) {
  const root = options.root ?? path.join(os.tmpdir(), 'localdrive-lan');
  const ttlMs = options.ttlMs ?? 15 * 60 * 1000;
  const maxFileBytes = options.maxFileBytes ?? 2 * 1024 * 1024 * 1024;
  const maxFilesPerSession = options.maxFilesPerSession ?? 100;
  const maxSessions = options.maxSessions ?? 20;
  const isAllowedPeer = options.isAllowedPeer ?? isLocalNetworkPeer;
  const isTrustedCaller = options.isTrustedCaller ?? isLoopbackAddress;
  const advertisedHost = options.advertisedHost ?? process.env.LOCALDRIVE_LAN_HOST ?? '';

  fsSync.mkdirSync(root, { recursive: true });
  const sessions = new Map<string, TransferSession>();

  const removeSession = async (token: string) => {
    const session = sessions.get(token);
    sessions.delete(token);
    if (session) await fs.rm(session.dir, { recursive: true, force: true }).catch(() => {});
  };

  const sweep = () => {
    const now = Date.now();
    for (const [token, s] of sessions) if (s.expiresAt <= now) void removeSession(token);
  };
  const sweeper = setInterval(sweep, 30_000);
  sweeper.unref?.();

  // Start clean: leftovers from a previous run are never reachable again.
  for (const entry of fsSync.readdirSync(root)) {
    if (TOKEN_RE.test(entry)) fsSync.rmSync(path.join(root, entry), { recursive: true, force: true });
  }

  const createSession = (kind: SessionKind): TransferSession => {
    sweep();
    if (sessions.size >= maxSessions) {
      const oldest = [...sessions.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
      if (oldest) void removeSession(oldest.token);
    }
    const token = crypto.randomBytes(16).toString('hex');
    const dir = path.join(root, token);
    fsSync.mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const session: TransferSession = { token, kind, dir, createdAt: now, expiresAt: now + ttlMs, files: [] };
    sessions.set(token, session);
    return session;
  };

  const liveSession = (token: string, kind: SessionKind): TransferSession | null => {
    if (!TOKEN_RE.test(token)) return null;
    const s = sessions.get(token);
    if (!s || s.kind !== kind) return null;
    if (s.expiresAt <= Date.now()) {
      void removeSession(token);
      return null;
    }
    return s;
  };

  const trustedOnly = (req: Request, res: Response, next: NextFunction) => {
    if (!isTrustedCaller(req.socket.remoteAddress)) {
      res.status(403).json({ error: 'Disponível apenas no computador que roda o LocalDrive.' });
      return;
    }
    next();
  };

  const peersOnly = (req: Request, res: Response, next: NextFunction) => {
    if (!isAllowedPeer(req.socket.remoteAddress)) {
      res.status(403).type('text/plain').send('Acesso permitido apenas pela rede local.');
      return;
    }
    next();
  };

  const uploader = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        const session = (_req as Request & { lanSession?: TransferSession }).lanSession;
        if (!session) return cb(new Error('Sessão inválida.'), '');
        cb(null, session.dir);
      },
      filename: (_req, _file, cb) => cb(null, crypto.randomBytes(8).toString('hex')),
    }),
    limits: { fileSize: maxFileBytes, files: maxFilesPerSession },
  });

  const collectUploads = (session: TransferSession, files: Express.Multer.File[] | undefined) => {
    const added: TransferFile[] = [];
    for (const f of files ?? []) {
      if (session.files.length >= maxFilesPerSession) {
        void fs.rm(f.path, { force: true });
        continue;
      }
      // multer decodes the multipart name as latin1; browsers send UTF-8.
      const decoded = Buffer.from(f.originalname, 'latin1').toString('utf8');
      const entry: TransferFile = {
        id: path.basename(f.path),
        name: sanitizeTransferName(decoded),
        size: f.size,
        mime: f.mimetype || 'application/octet-stream',
        diskPath: f.path,
        addedAt: Date.now(),
      };
      session.files.push(entry);
      added.push(entry);
    }
    return added;
  };

  const publicFile = (f: TransferFile) => ({ id: f.id, name: f.name, size: f.size, addedAt: f.addedAt });

  const sendFile = (res: Response, file: TransferFile) => {
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Length', String(file.size));
    res.setHeader('Content-Disposition', contentDispositionAttachment(file.name));
    res.setHeader('Cache-Control', 'no-store');
    fsSync.createReadStream(file.diskPath).pipe(res);
  };

  // ---------- Computer side (loopback only) ----------

  app.get('/api/lan/info', trustedOnly, (req, res) => {
    const port = req.socket.localPort ?? 0;
    const addresses = advertisedHost
      ? [{ address: advertisedHost, interface: 'configurado' }]
      : listLanAddresses(os.networkInterfaces());
    res.json({ available: true, port, addresses, ttlMs });
  });

  app.post(
    '/api/lan/shares',
    trustedOnly,
    (req, _res, next) => {
      (req as Request & { lanSession?: TransferSession }).lanSession = createSession('share');
      next();
    },
    (req, res, next) => {
      const session = (req as Request & { lanSession?: TransferSession }).lanSession!;
      uploader.array('files', maxFilesPerSession)(req, res, (err: unknown) => {
        if (err) {
          void removeSession(session.token);
          next(err);
          return;
        }
        collectUploads(session, req.files as Express.Multer.File[]);
        if (session.files.length === 0) {
          void removeSession(session.token);
          res.status(400).json({ error: 'Nenhum arquivo recebido.' });
          return;
        }
        res.json({ token: session.token, expiresAt: session.expiresAt, files: session.files.map(publicFile) });
      });
    }
  );

  app.post('/api/lan/inboxes', trustedOnly, (_req, res) => {
    const session = createSession('inbox');
    res.json({ token: session.token, expiresAt: session.expiresAt });
  });

  app.get('/api/lan/inboxes/:token', trustedOnly, (req, res) => {
    const session = liveSession(req.params.token, 'inbox');
    if (!session) {
      // 200 + flag (not 410): the computer polls this, and an expected
      // expiry shouldn't show up as a network error in its console.
      res.json({ expired: true, files: [] });
      return;
    }
    res.json({ expired: false, expiresAt: session.expiresAt, files: session.files.map(publicFile) });
  });

  app.get('/api/lan/inboxes/:token/files/:id', trustedOnly, (req, res) => {
    const session = liveSession(req.params.token, 'inbox');
    const file = session && FILE_ID_RE.test(req.params.id) ? session.files.find((f) => f.id === req.params.id) : null;
    if (!file) {
      res.status(404).json({ error: 'Arquivo não encontrado.' });
      return;
    }
    sendFile(res, file);
  });

  app.delete('/api/lan/sessions/:token', trustedOnly, async (req, res) => {
    if (TOKEN_RE.test(req.params.token)) await removeSession(req.params.token);
    res.json({ ok: true });
  });

  // ---------- Phone side (local network peers) ----------

  app.get('/lan/r/:token', peersOnly, (req, res) => {
    const session = liveSession(req.params.token, 'share');
    if (!session) return sendExpired(res);
    sendPage(res, sharePage(session));
  });

  app.get('/lan/r/:token/f/:id', peersOnly, (req, res) => {
    const session = liveSession(req.params.token, 'share');
    const file = session && FILE_ID_RE.test(req.params.id) ? session.files.find((f) => f.id === req.params.id) : null;
    if (!file) {
      res.status(404).type('text/plain').send('Arquivo não encontrado ou link expirado.');
      return;
    }
    sendFile(res, file);
  });

  app.get('/lan/u/:token', peersOnly, (req, res) => {
    const session = liveSession(req.params.token, 'inbox');
    if (!session) return sendExpired(res);
    const sent = Number.parseInt(String(req.query.enviados ?? ''), 10);
    sendPage(res, uploadPage(session, Number.isFinite(sent) ? sent : null));
  });

  app.post(
    '/lan/u/:token/upload',
    peersOnly,
    (req, res, next) => {
      const session = liveSession(req.params.token, 'inbox');
      if (!session) {
        res.status(410).json({ error: 'Este link expirou. Gere um novo QR code no computador.' });
        return;
      }
      (req as Request & { lanSession?: TransferSession }).lanSession = session;
      next();
    },
    (req, res, next) => {
      const session = (req as Request & { lanSession?: TransferSession }).lanSession!;
      uploader.array('files', maxFilesPerSession)(req, res, (err: unknown) => {
        if (err) {
          next(err);
          return;
        }
        const added = collectUploads(session, req.files as Express.Multer.File[]);
        if ((req.get('accept') ?? '').includes('application/json')) {
          res.json({ received: added.length });
        } else {
          // No-JS form post: back to the page with a confirmation.
          res.redirect(303, `/lan/u/${session.token}?enviados=${added.length}`);
        }
      });
    }
  );

  return {
    /** For tests and shutdown. */
    dispose: async () => {
      clearInterval(sweeper);
      await Promise.all([...sessions.keys()].map(removeSession));
    },
    sessionCount: () => sessions.size,
  };
}

// ---------- Phone pages ----------

function sendPage(res: Response, page: { html: string; nonce: string }) {
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${page.nonce}'; connect-src 'self'; form-action 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'`
  );
  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(page.html);
}

function sendExpired(res: Response) {
  res.status(410);
  sendPage(
    res,
    layout(
      'Link expirado',
      `<h1>Este link expirou</h1>
       <p class="lead">Por segurança, cada QR code vale por alguns minutos. Gere um novo no computador e escaneie de novo.</p>`,
      ''
    )
  );
}

function untilLabel(expiresAt: number) {
  return new Date(expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function sharePage(session: TransferSession) {
  const rows = session.files
    .map(
      (f) => `<li>
        <div class="file"><span class="name">${escapeHtml(f.name)}</span><span class="meta">${formatTransferSize(f.size)}</span></div>
        <a class="btn" href="/lan/r/${session.token}/f/${f.id}" download="${escapeHtml(f.name)}">Baixar</a>
      </li>`
    )
    .join('');
  const count = session.files.length;
  return layout(
    'Arquivos do computador',
    `<h1>${count === 1 ? 'Um arquivo para você' : `${count} arquivos para você`}</h1>
     <p class="lead">Enviados do computador pela sua rede Wi-Fi. Toque em Baixar em cada um. O link vale até ${untilLabel(session.expiresAt)}. Atenção: esta página usa conexão não segura — quem está no mesmo Wi-Fi pode ver os arquivos. Use só em rede de confiança.</p>
     <ul class="list">${rows}</ul>`,
    ''
  );
}

function uploadPage(session: TransferSession, sentCount: number | null) {
  const notice =
    sentCount !== null
      ? `<p class="ok" role="status">${sentCount === 1 ? '1 arquivo enviado' : `${sentCount} arquivos enviados`} para o computador.</p>`
      : '';
  const body = `<h1>Enviar para o computador</h1>
    <p class="lead">Os arquivos vão direto para a pasta aberta no LocalDrive, pela sua rede Wi-Fi. Este link vale até ${untilLabel(session.expiresAt)}. Atenção: esta página usa conexão não segura — quem está no mesmo Wi-Fi pode ver os arquivos enviados. Use só em rede de confiança.</p>
    ${notice}
    <form id="f" method="post" action="/lan/u/${session.token}/upload" enctype="multipart/form-data">
      <label class="pick">
        <input id="files" type="file" name="files" multiple required>
        <span>Escolher arquivos</span>
      </label>
      <ul id="sel" class="list" hidden></ul>
      <button class="btn primary" type="submit" id="send">Enviar</button>
      <div id="bar" class="bar" hidden><div></div></div>
      <p id="msg" class="msg" role="status"></p>
    </form>`;
  const script = `
  (function(){
    var form=document.getElementById('f'),input=document.getElementById('files'),sel=document.getElementById('sel'),
        send=document.getElementById('send'),bar=document.getElementById('bar'),fill=bar.firstElementChild,msg=document.getElementById('msg');
    function size(b){var u=['B','KB','MB','GB'],i=0;while(b>=1024&&i<3){b/=1024;i++}return (i?b.toFixed(b<10?1:0):b)+' '+u[i]}
    input.addEventListener('change',function(){
      sel.innerHTML='';
      for(var i=0;i<input.files.length;i++){var li=document.createElement('li');var d=document.createElement('div');d.className='file';
        var n=document.createElement('span');n.className='name';n.textContent=input.files[i].name;
        var m=document.createElement('span');m.className='meta';m.textContent=size(input.files[i].size);
        d.appendChild(n);d.appendChild(m);li.appendChild(d);sel.appendChild(li)}
      sel.hidden=input.files.length===0;msg.textContent='';
    });
    form.addEventListener('submit',function(e){
      if(!input.files.length)return;e.preventDefault();
      var xhr=new XMLHttpRequest();xhr.open('POST',form.action);xhr.setRequestHeader('Accept','application/json');
      send.disabled=true;bar.hidden=false;fill.style.width='0%';msg.textContent='Enviando…';
      xhr.upload.onprogress=function(ev){if(ev.lengthComputable){fill.style.width=Math.round(ev.loaded/ev.total*100)+'%'}};
      xhr.onload=function(){send.disabled=false;
        if(xhr.status>=200&&xhr.status<300){var n=JSON.parse(xhr.responseText).received;
          msg.textContent=(n===1?'1 arquivo enviado':n+' arquivos enviados')+'. Pode escolher mais.';
          msg.className='msg ok';input.value='';sel.innerHTML='';sel.hidden=true;fill.style.width='100%'}
        else{var t='Não foi possível enviar.';try{t=JSON.parse(xhr.responseText).error||t}catch(_){}
          msg.textContent=t;msg.className='msg err';bar.hidden=true}};
      xhr.onerror=function(){send.disabled=false;bar.hidden=true;msg.className='msg err';
        msg.textContent='A conexão caiu. Confira se o celular e o computador estão no mesmo Wi-Fi e tente de novo.'};
      xhr.send(new FormData(form));
    });
  })();`;
  return layout('Enviar para o computador', body, script);
}

function layout(title: string, body: string, script: string) {
  const nonce = crypto.randomBytes(12).toString('base64');
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#f6f8f8" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0b1013" media="(prefers-color-scheme: dark)">
<title>${escapeHtml(title)} · LocalDrive</title>
<style>
  :root{--paper:#f6f8f8;--surface:#fff;--line:#dce3e5;--ink:#172024;--muted:#52616a;--accent:#1b6c7b;--accent-ink:#fff;--ok:#1f8a4f;--err:#b4231b;color-scheme:light}
  @media (prefers-color-scheme:dark){:root{--paper:#0b1013;--surface:#11181c;--line:#263137;--ink:#eef3f4;--muted:#9aabb2;--accent:#4ea7b5;--accent-ink:#0b1013;--ok:#6fd09a;--err:#f08a80;color-scheme:dark}}
  *{box-sizing:border-box}
  body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%}
  main{max-width:34rem;margin:0 auto;padding:28px 16px calc(32px + env(safe-area-inset-bottom))}
  .brand{display:flex;align-items:center;gap:10px;font-weight:600;font-size:15px;margin-bottom:28px}
  .brand svg{width:28px;height:28px}
  h1{font-size:26px;line-height:1.15;letter-spacing:-.01em;margin:0 0 8px}
  .lead{color:var(--muted);margin:0 0 22px}
  .list{list-style:none;margin:0 0 18px;padding:0;border:1px solid var(--line);border-radius:10px;background:var(--surface)}
  .list li{display:flex;align-items:center;gap:12px;padding:12px 14px;border-top:1px solid var(--line)}
  .list li:first-child{border-top:0}
  .file{min-width:0;flex:1;display:flex;flex-direction:column}
  .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
  .meta{color:var(--muted);font-size:13px;font-variant-numeric:tabular-nums}
  .btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border-radius:8px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
  .btn.primary{width:100%;background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
  .btn:disabled{opacity:.5}
  .btn:focus-visible,.pick:focus-within{outline:2px solid var(--accent);outline-offset:2px}
  .pick{display:flex;align-items:center;justify-content:center;min-height:120px;margin-bottom:14px;border:1px solid var(--line);border-radius:10px;background:var(--surface);font-weight:600;cursor:pointer;position:relative}
  .pick input{position:absolute;inset:0;opacity:0;cursor:pointer}
  .bar{height:6px;border-radius:3px;background:var(--line);overflow:hidden;margin-top:14px}
  .bar>div{height:100%;width:0;background:var(--accent);transition:width .2s}
  .msg{min-height:1.5em;margin:12px 0 0;color:var(--muted)}
  .ok{color:var(--ok)} .err{color:var(--err)}
  p.ok{margin:0 0 16px;font-weight:500}
  @media (prefers-reduced-motion:reduce){.bar>div{transition:none}}
</style>
</head>
<body>
<main>
  <div class="brand" aria-label="LocalDrive">
    <svg viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="112" fill="#1b6c7b"/><path d="M112 170c0-15.5 12.5-28 28-28h86c7.4 0 14.5 2.9 19.8 8.2L268 172h104c15.5 0 28 12.5 28 28v148c0 15.5-12.5 28-28 28H140c-15.5 0-28-12.5-28-28V170z" fill="#fff"/><path d="M226 340 L286 214" stroke="#1b6c7b" stroke-width="30" stroke-linecap="round"/></svg>
    LocalDrive
  </div>
  ${body}
</main>
${script ? `<script nonce="${nonce}">${script}</script>` : ''}
</body>
</html>`;
  return { html, nonce };
}
