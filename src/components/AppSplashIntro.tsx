import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BrandMark } from './BrandMark';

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
              className="relative w-20 h-20 drop-shadow-xl"
            >
              <BrandMark className="w-20 h-20" />
            </motion.div>

            {/* Brand Name */}
            <motion.h1
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.14, ease: EASE_OUT_EXPO }}
              className="mt-5 font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50"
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
