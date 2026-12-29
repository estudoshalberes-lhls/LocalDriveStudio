/**
 * What to remember about a video at `position` of `duration` seconds, the same
 * for the viewer and for the player window: watched from 90%; from 95% the
 * resume position is forgotten (`null`); `undefined` leaves it as it is.
 */
export function playbackUpdate(position: number, duration: number): { watched: boolean; resume: number | null | undefined } {
  if (!(duration > 0) || !Number.isFinite(position)) return { watched: false, resume: undefined };
  const done = position / duration;
  return { watched: done >= 0.9, resume: done >= 0.95 ? null : position > 5 ? position : undefined };
}
