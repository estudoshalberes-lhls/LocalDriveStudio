import { useEffect, useState } from 'react';
import { loadWatchedVideos, VIDEO_WATCHED_EVENT } from '../services/videoWatched';

export function useWatchedVideos(workspaceKey: string): Record<string, number> {
  const [map, setMap] = useState(() => loadWatchedVideos(workspaceKey));
  useEffect(() => {
    const sync = () => setMap(loadWatchedVideos(workspaceKey));
    sync();
    window.addEventListener(VIDEO_WATCHED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(VIDEO_WATCHED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [workspaceKey]);
  return map;
}
