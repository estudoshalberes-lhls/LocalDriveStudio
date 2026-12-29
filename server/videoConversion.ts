/** What to do with a video the player cannot show as it is (no I/O here). */

export interface VideoProbe {
  vcodec: string;
  pixFmt: string;
  width: number;
  height: number;
  acodec: string;
  duration: number;
}

/**
 * Reads `ffmpeg -i`: ffprobe is not shipped with the installed app.
 * The cover art some files carry is not a video stream.
 */
export function parseFfmpegProbe(stderr: string): VideoProbe {
  const probe: VideoProbe = { vcodec: 'desconhecido', pixFmt: '', width: 0, height: 0, acodec: 'nenhum', duration: 0 };
  const time = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (time) probe.duration = Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]);

  for (const line of stderr.split('\n')) {
    const stream = line.match(/Stream #\d+:\d+.*?: (Video|Audio): (.*)$/);
    if (!stream || line.includes('(attached pic)')) continue;
    // Drop "(High)", "(avc1 / 0x31637661)", "(tv, bt709)"... before splitting on commas.
    let text = stream[2];
    while (/\([^()]*\)/.test(text)) text = text.replace(/\([^()]*\)/g, '');
    const fields = text.split(',').map((field) => field.trim());
    const codec = fields[0].split(' ')[0];
    if (stream[1] === 'Audio') {
      if (probe.acodec === 'nenhum') probe.acodec = codec;
    } else if (probe.vcodec === 'desconhecido') {
      probe.vcodec = codec;
      probe.pixFmt = fields[1]?.split(' ')[0] ?? '';
      const size = text.match(/\b(\d{2,5})x(\d{2,5})\b/);
      if (size) {
        probe.width = Number(size[1]);
        probe.height = Number(size[2]);
      }
    }
  }
  return probe;
}

/**
 * ffmpeg arguments for a playable MP4. Whatever already plays is copied, which
 * takes seconds; only the rest is converted.
 * `playable`: video codecs the player is known to show (used when only the
 * sound is missing).
 */
export function buildPreviewArgs(
  probe: VideoProbe,
  { input, output, playable = [] }: { input: string; output: string; playable?: string[] }
): { args: string[]; mode: 'remux' | 'transcode' } {
  const eightBit = !probe.pixFmt || probe.pixFmt === 'yuv420p' || probe.pixFmt === 'yuvj420p';
  const copyVideo =
    (probe.vcodec === 'h264' && eightBit) ||
    (['h264', 'hevc', 'vp9', 'av1'].includes(probe.vcodec) && playable.includes(probe.vcodec));
  const copyAudio = probe.acodec === 'aac' || probe.acodec === 'mp3';

  const video = copyVideo
    ? ['-c:v', 'copy', ...(probe.vcodec === 'hevc' ? ['-tag:v', 'hvc1'] : [])]
    : ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p'];
  const audio = copyAudio ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k', '-ac', '2'];

  return {
    // Quiet: a long conversion would otherwise overflow the output buffer.
    args: ['-hide_banner', '-nostats', '-loglevel', 'error', '-y', '-i', input, '-map', '0:V:0?', '-map', '0:a:0?', ...video, ...audio, '-movflags', '+faststart', output],
    mode: copyVideo ? 'remux' : 'transcode',
  };
}
