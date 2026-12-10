/**
 * Organizer work that runs while any screen of the app is open (or the app
 * sits in the tray): reminders and the small index used by the main search.
 * Both come from a cache the Organizador writes on every change, refreshed
 * from the folder itself when it can be read without asking.
 */
import { useEffect, useRef } from 'react';
import { organizerSearchIndex, upcomingReminders, type OrgData, type OrgSearchEntry, type Reminder } from '../utils/organizer';
import { folderPermission, loadOrganizerFolder, organizerIsLocked, readOrganizer } from './organizerStore';

const CACHE_KEY = 'ld-org-cache';
const FIRED_KEY = 'ld-org-fired';
const PENDING_KEY = 'ld-org-open-card';
export const OPEN_CARD_EVENT = 'ld-org-open-card';

export interface CachedSubject {
  id: string;
  name: string;
  color: string;
}

interface OrgCache {
  reminders: Reminder[];
  index: OrgSearchEntry[];
  subjects?: CachedSubject[];
  locked: boolean;
  savedAt: number;
}

function read<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: reminders keep working while the organizer is open
  }
}

/** Called by the Organizador on every change. A protected organizer keeps no titles outside the file. */
export function writeOrganizerCache(data: OrgData, locked: boolean, now = Date.now()) {
  const reminders = upcomingReminders(data, now, 30).map((r) => (locked ? { ...r, title: 'Lembrete do organizador', body: 'Abra o organizador para ver.' } : r));
  const subjects: CachedSubject[] = locked
    ? []
    : (data.subjects ?? []).map((s) => ({ id: s.id, name: s.name, color: s.color }));
  write(CACHE_KEY, { reminders, index: locked ? [] : organizerSearchIndex(data), subjects, locked, savedAt: now } satisfies OrgCache);
}

export function readOrganizerIndex(): OrgSearchEntry[] {
  return read<OrgCache | null>(CACHE_KEY, null)?.index ?? [];
}

export function readOrganizerSubjects(): CachedSubject[] {
  return read<OrgCache | null>(CACHE_KEY, null)?.subjects ?? [];
}

export function notificationState(): NotificationPermission | 'unsupported' {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

export async function askNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
}

/** Asks the organizer (open now or later) to show a card. */
export function requestOpenCard(cardId: string) {
  try {
    sessionStorage.setItem(PENDING_KEY, cardId);
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(OPEN_CARD_EVENT, { detail: cardId }));
}

export function takePendingCard(): string | null {
  try {
    const id = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    return id;
  } catch {
    return null;
  }
}

/** Reminders that are due now and not shown yet (pure, for tests). */
export function dueReminders(reminders: Reminder[], fired: Record<string, number>, now: number, graceMs = 6 * 3600000): Reminder[] {
  return reminders.filter((r) => r.at <= now && r.at > now - graceMs && !fired[r.key]);
}

async function refreshFromFolder() {
  try {
    const dir = await loadOrganizerFolder();
    if (!dir || (await folderPermission(dir)) !== 'granted') return;
    if (await organizerIsLocked(dir)) return; // keeps the generic reminders the organizer saved
    const res = await readOrganizer(dir);
    writeOrganizerCache(res.data, false);
  } catch {
    // keep the cache
  }
}

interface Options {
  onOpen: (cardId?: string) => void;
  /** Shown inside the app when system notifications are off. */
  onInApp: (r: Reminder) => void;
  /** Brings the desktop window to the front (tray). */
  focusWindow?: () => void;
}

export function useOrganizerReminders({ onOpen, onInApp, focusWindow }: Options) {
  const opts = useRef({ onOpen, onInApp, focusWindow });
  opts.current = { onOpen, onInApp, focusWindow };

  useEffect(() => {
    let alive = true;
    const tick = () => {
      if (!alive) return;
      const now = Date.now();
      const cache = read<OrgCache | null>(CACHE_KEY, null);
      if (!cache) return;
      const fired = read<Record<string, number>>(FIRED_KEY, {});
      const due = dueReminders(cache.reminders, fired, now);
      if (!due.length) return;
      for (const r of due) {
        fired[r.key] = now;
        if (notificationState() === 'granted') {
          try {
            const n = new Notification(r.title, { body: r.body, tag: r.key, icon: '/pwa-192x192.png' });
            n.onclick = () => {
              opts.current.focusWindow?.();
              window.focus();
              opts.current.onOpen(r.cardId);
              n.close();
            };
            continue;
          } catch {
            // fall back to the in-app message
          }
        }
        opts.current.onInApp(r);
      }
      // forget keys older than 40 days
      for (const [k, t] of Object.entries(fired)) if (now - t > 40 * 86400000) delete fired[k];
      write(FIRED_KEY, fired);
    };
    void refreshFromFolder().then(tick);
    const timer = window.setInterval(tick, 30000);
    const refresher = window.setInterval(() => void refreshFromFolder(), 30 * 60000);
    const onStorage = (e: StorageEvent) => e.key === CACHE_KEY && tick();
    window.addEventListener('storage', onStorage);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearInterval(refresher);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
}
