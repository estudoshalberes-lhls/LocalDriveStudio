import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';

interface AppSplashIntroProps {
  onComplete?: () => void;
  durationMs?: number;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function AppSplashIntro({
  onComplete,
  durationMs = 1450,
}: AppSplashIntroProps) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const effectiveDuration = prefersReduced ? 550 : durationMs;

    const timer = window.setTimeout(() => {
      setVisible(false);
    }, effectiveDuration);

    const handleSkipKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        setVisible(false);
      }
    };
    window.addEventListener('keydown', handleSkipKey);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleSkipKey);
    };
  }, [durationMs]);

  return (
    <AnimatePresence onExitComplete={onComplete}>
      {visible && (
        <motion.div
          key="app-splash-intro"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.02 }}
          transition={{ duration: 0.38, ease: EASE_OUT_EXPO }}
          onClick={() => setVisible(false)}
          role="presentation"
          aria-label="LocalDrive Studio carregando"
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 select-none cursor-pointer overflow-hidden"
        >
          {/* Subtle architectural ambient light */}
          <div
            className="pointer-events-none absolute inset-0 opacity-70 dark:opacity-50"
            style={{
              background:
                'radial-gradient(circle at 50% 42%, rgba(37, 99, 235, 0.14), transparent 58%)',
            }}
          />

          <div className="relative flex flex-col items-center text-center px-6">
            {/* Brand Logo Mark */}
            <motion.div
              initial={{ opacity: 0, scale: 0.82, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
              className="relative w-20 h-20 rounded-2xl bg-gradient-to-br from-blue-600 via-blue-600 to-indigo-700 shadow-xl shadow-blue-600/25 flex items-center justify-center border border-white/20"
            >
              <svg
                viewBox="0 0 48 48"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="w-11 h-11 text-white"
                aria-hidden="true"
              >
                {/* Layered folder / local drive emblem */}
                <path
                  d="M8 16.5C8 13.7386 10.2386 11.5 13 11.5H19.4C20.55 11.5 21.64 12.02 22.36 12.92L24.14 15.14C24.52 15.62 25.1 15.9 25.71 15.9H35C37.7614 15.9 40 18.1386 40 20.9V31.5C40 34.2614 37.7614 36.5 35 36.5H13C10.2386 36.5 8 34.2614 8 31.5V16.5Z"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinejoin="round"
                  fill="rgba(255,255,255,0.12)"
                />
                {/* Drive storage bar */}
                <rect
                  x="13.5"
                  y="25.5"
                  width="21"
                  height="6"
                  rx="2.5"
                  fill="currentColor"
                  fillOpacity="0.92"
                />
                <circle cx="17.5" cy="28.5" r="1.4" fill="#2563EB" />
                <rect
                  x="21.5"
                  y="27.5"
                  width="9.5"
                  height="2"
                  rx="1"
                  fill="#2563EB"
                  fillOpacity="0.85"
                />
              </svg>
            </motion.div>

            {/* Brand Name */}
            <motion.h1
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.14, ease: EASE_OUT_EXPO }}
              className="mt-5 font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50"
            >
              LocalDrive Studio
            </motion.h1>

            {/* Concise subtitle */}
            <motion.p
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.26, ease: EASE_OUT_EXPO }}
              className="mt-1.5 text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400"
            >
              Explorador e estúdio local de arquivos
            </motion.p>

            {/* Sleek timed progress bar */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3, delay: 0.3 }}
              className="mt-6 w-40 h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden"
            >
              <motion.div
                initial={{ x: '-100%' }}
                animate={{ x: '0%' }}
                transition={{
                  duration: Math.max(0.45, (durationMs - 250) / 1000),
                  ease: EASE_OUT_EXPO,
                }}
                className="h-full w-full rounded-full bg-blue-600 dark:bg-blue-400"
              />
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
