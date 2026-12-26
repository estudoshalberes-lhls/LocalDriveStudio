import type { NextFunction, Request, Response } from 'express';
import { isLoopbackAddress, isPrivateNetworkAddress } from './lanUtils.ts';

/**
 * Guardas de acesso local do servidor (itens C1/A1 da revisão de 2026-12-26).
 *
 * O servidor escuta em 0.0.0.0 para o celular/outros PCs da rede alcançarem as
 * rotas de pareamento (remote/LAN/WebHD, que têm guardas próprias). As rotas
 * pesadas de conversão/mídia, porém, só fazem sentido para o próprio
 * computador: sem esta guarda, qualquer aparelho do Wi-Fi podia mandar
 * arquivos para ffmpeg/LibreOffice/sharp processarem, e um site com DNS
 * rebinding podia ler as respostas como se fosse a origem local.
 */

/** True quando quem chamou é o próprio computador (nunca via X-Forwarded-For). */
export function isLoopbackRequest(req: Pick<Request, 'socket'>): boolean {
  return isLoopbackAddress(req.socket?.remoteAddress);
}

/**
 * Middleware: só o próprio computador. `LOCALDRIVE_ALLOW_LAN_CONVERT=1`
 * reabre para a rede local (uso consciente, ex.: converter a partir de outro
 * PC da casa) — a checagem de Host/Origin continua valendo.
 */
export function loopbackOnly(env: NodeJS.ProcessEnv = process.env) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (isLoopbackRequest(req)) {
      next();
      return;
    }
    if (env.LOCALDRIVE_ALLOW_LAN_CONVERT === '1' && isPrivateNetworkAddress(req.socket?.remoteAddress)) {
      next();
      return;
    }
    res.status(403).json({
      error: 'Este recurso só está disponível no próprio computador (localhost).',
    });
  };
}

/** Rotas que precisam ser alcançáveis da rede local e têm guardas próprias. */
const LAN_ROUTE_PREFIXES = ['/api/remote/', '/api/lan/', '/api/web-hd/'];

export function isLanFacingRoute(pathname: string): boolean {
  return LAN_ROUTE_PREFIXES.some((p) => pathname.startsWith(p));
}

function hostnameOf(hostHeader: string): string {
  const raw = hostHeader.trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end > 0 ? raw.slice(1, end) : raw;
  }
  return raw.split(':')[0];
}

/**
 * Host aceitável para as rotas locais: localhost, loopback, IP privado da LAN
 * (acesso pelo IP do PC) ou nome .local (mDNS). Um domínio público apontando
 * para 127.0.0.1 (DNS rebinding) não passa. Domínios próprios/túneis podem
 * ser liberados explicitamente em LOCALDRIVE_ALLOWED_HOSTS (separados por
 * vírgula, sem porta).
 */
export function isAllowedLocalHost(hostHeader: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const host = hostnameOf(hostHeader);
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (isLoopbackAddress(host) || isPrivateNetworkAddress(host)) return true;
  const allowed = (env.LOCALDRIVE_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(host);
}

/**
 * Anti DNS-rebinding/CSRF para /api/* (exceto rotas de pareamento da LAN):
 * - Host precisa ser local (ver isAllowedLocalHost);
 * - Origin, quando presente, precisa ser a mesma origem do Host — um site
 *   qualquer fazendo POST para http://localhost:47821 é bloqueado aqui, mesmo
 *   sem CORS envolvido.
 */
export function localHostOriginGuard(env: NodeJS.ProcessEnv = process.env) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.path.startsWith('/api/') || isLanFacingRoute(req.path)) {
      next();
      return;
    }
    const host = String(req.headers.host || '');
    if (!isAllowedLocalHost(host, env)) {
      res.status(403).json({ error: 'Host não permitido para este servidor local.' });
      return;
    }
    const origin = String(req.headers.origin || '');
    if (origin) {
      let originHost = '';
      try {
        originHost = new URL(origin).host.toLowerCase();
      } catch {
        originHost = '';
      }
      if (!originHost || originHost !== host.trim().toLowerCase()) {
        res.status(403).json({ error: 'Origem não permitida para este servidor local.' });
        return;
      }
    }
    next();
  };
}
