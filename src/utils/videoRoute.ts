/**
 * Which way a video plays inside the program's own viewer. Everything stays
 * in the program window: what Chromium decodes plays straight from the disk
 * (streaming/Range, no conversion), the rest is converted on demand by the
 * app's FFmpeg and streamed progressively into the same viewer.
 */
import { isTranscodeRecommendedVideoExtension } from './fileHelpers';

export type VideoRoute =
  /** Chromium plays it as it is: MP4/WebM/MOV/MKV... straight from the HD. */
  | 'direct'
  /** FLV/F4V with H.264+AAC/MP3: mpegts.js (MSE), still inside the viewer. */
  | 'mpegts-flv'
  /** TS/MTS/M2TS with H.264: mpegts.js (MSE), still inside the viewer. */
  | 'mpegts-ts'
  /** FFmpeg of the app converts/remuxes, playing while it converts. */
  | 'convert'
  /** Picture plays, sound does not (Dolby/DTS...): convert only the sound. */
  | 'convert-audio';

export interface VideoRouteInput {
  extension: string;
  /** Engine the person picked in the viewer menu; 'auto' is the default. */
  mode?: 'auto' | 'native' | 'mpegts' | 'server' | 'wasm-remux' | 'wasm-transcode';
  /** FLV probe: codecs inside the file, when already read. */
  flvMseCompatible?: boolean | null;
  /** Name of a sound format Chromium cannot play here (AC-3, DTS...). */
  unplayableAudio?: string | null;
}

const FLV_EXTENSIONS = new Set(['flv', 'f4v']);
const MPEGTS_EXTENSIONS = new Set(['ts', 'mts', 'm2ts']);

export function decideVideoRoute({
  extension,
  mode = 'auto',
  flvMseCompatible = null,
  unplayableAudio = null,
}: VideoRouteInput): VideoRoute {
  const ext = extension.toLowerCase().replace(/^\./, '');

  if (mode === 'native') return 'direct';
  if (mode === 'server' || mode === 'wasm-remux' || mode === 'wasm-transcode') return 'convert';
  if (mode === 'mpegts') return MPEGTS_EXTENSIONS.has(ext) ? 'mpegts-ts' : 'mpegts-flv';

  // auto
  if (FLV_EXTENSIONS.has(ext)) {
    // Legacy FLV codecs (Sorenson/VP6/HEVC...) have no MSE picture: convert
    // straight away instead of a black screen first.
    return flvMseCompatible === false ? 'convert' : 'mpegts-flv';
  }
  if (MPEGTS_EXTENSIONS.has(ext)) return 'mpegts-ts';
  // AVI, WMV, VOB, MPG, RM, WTV, MXF, OGG...: Chromium does not play these.
  // 3GP/3G2 usually play as they are; the viewer's error path converts them.
  if (isTranscodeRecommendedVideoExtension(ext) && ext !== '3gp' && ext !== '3g2') {
    return 'convert';
  }
  // MP4/MKV/MOV whose picture plays but whose sound Chromium cannot decode.
  if (unplayableAudio) return 'convert-audio';
  return 'direct';
}
