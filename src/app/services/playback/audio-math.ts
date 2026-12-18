/** Audio on the timeline is measured in frames at this rate; clips play at `fps / AUDIO_FPS`. */
export const AUDIO_FPS = 60;

export type AudioSource = { kind: 'url'; url: string } | { kind: 'file'; name: string };

/** An audio item of a Kompakkt sequence (always ambient). */
export type AudioItem = {
  id: string;
  kind: 'audio';
  /** the file name, or the last path segment of the URL */
  name: string;
  /** timeline frame where it starts */
  start: number;
  /**
   * frames it lasts on the timeline (the part that is heard); the whole file is
   * `trimStart + duration + trimEnd` frames. 0 until the file was loaded once.
   */
  duration: number;
  /** frames cut from the start and the end of the file */
  trimStart: number;
  trimEnd: number;
  /** 0..1 */
  volume: number;
  source: AudioSource;
};

export type TrackKind = 'animation' | 'audio';

/** An audio item that sounds now, and where in its file (seconds). */
export type AudioCue = { id: string; offset: number };

/** The audio items that sound at timeline frame `time`, and where in their file. */
export function audioAt(items: readonly AudioItem[], time: number): AudioCue[] {
  return items
    .filter(item => item.duration > 0 && item.start <= time && time < item.start + item.duration)
    .map(item => ({ id: item.id, offset: (item.trimStart + time - item.start) / AUDIO_FPS }));
}

/** Frames of an audio file as shown in the edit dialog's range fields: seconds, two decimals. */
export function audioSeconds(frames: number): number {
  return Math.round((frames / AUDIO_FPS) * 100) / 100;
}

/** The part of an audio file that is heard, in frames (`trimStart + duration + trimEnd` = file). */
export type AudioRange = { trimStart: number; duration: number; trimEnd: number };

/**
 * The range of a file of `totalFrames` frames from the seconds entered in the edit dialog. A field
 * that still shows its initial value keeps the item's exact frames (the display is rounded); an
 * edited field is rounded to whole frames. The range is clamped to the file and lasts at least a
 * frame. null: no usable range (not numbers, from below 0 or past the end of the file, to not
 * after from).
 */
export function audioRangeFromSeconds(
  fromS: number,
  toS: number,
  totalFrames: number,
  initial: { fromS: number; toS: number; trimStart: number; duration: number },
): AudioRange | null {
  if (!Number.isFinite(fromS) || !Number.isFinite(toS) || totalFrames < 1) return null;
  if (fromS < 0 || toS <= fromS) return null;
  const from = fromS === initial.fromS ? initial.trimStart : Math.round(fromS * AUDIO_FPS);
  if (from >= totalFrames) return null;
  const to =
    toS === initial.toS ? initial.trimStart + initial.duration : Math.round(toS * AUDIO_FPS);
  const trimStart = Math.max(0, Math.min(from, totalFrames - 1));
  const duration = Math.min(to, totalFrames) - trimStart;
  if (duration < 1) return null;
  return { trimStart, duration, trimEnd: totalFrames - trimStart - duration };
}

/** Frames (at AUDIO_FPS) a file of `seconds` takes, rounded up. */
export function audioFrames(seconds: number): number {
  return Math.ceil(seconds * AUDIO_FPS - 1e-9);
}

/** The name shown for a source: the file name, or the URL's last path segment (else its host). */
export function audioName(source: AudioSource): string {
  if (source.kind === 'file') return source.name;
  try {
    const url = new URL(source.url, 'https://local.invalid/');
    const last = url.pathname.split('/').filter(Boolean).at(-1);
    return last ? decodeURIComponent(last) : url.host;
  } catch {
    return source.url;
  }
}

/** One kind per track; missing entries are animation tracks, extra entries are dropped. */
export function trackKindsFor(kinds: readonly TrackKind[] | undefined, count: number): TrackKind[] {
  return Array.from({ length: count }, (_, i) => (kinds?.[i] === 'audio' ? 'audio' : 'animation'));
}

const finite = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** An imported audio item with clean values; null when it has no usable source. */
export function normalizeAudioItem(item: Partial<AudioItem>): Omit<AudioItem, 'id'> | null {
  const source = item.source;
  const valid =
    (source?.kind === 'url' && typeof source.url === 'string' && source.url) ||
    (source?.kind === 'file' && typeof source.name === 'string' && source.name);
  if (!valid || !source) return null;
  return {
    kind: 'audio',
    name: typeof item.name === 'string' && item.name ? item.name : audioName(source),
    start: Math.max(0, Math.round(finite(item.start, 0))),
    duration: Math.max(0, finite(item.duration, 0)),
    trimStart: Math.max(0, finite(item.trimStart, 0)),
    trimEnd: Math.max(0, finite(item.trimEnd, 0)),
    volume: Math.min(1, Math.max(0, finite(item.volume, 1))),
    source,
  };
}

/**
 * The first whole-frame start at or after `wanted` where an item of `duration` frames overlaps
 * none of `others` (any order). Items that were not loaded yet (duration 0) overlap nothing.
 */
export function firstFreeStart(
  others: readonly { start: number; duration: number }[],
  duration: number,
  wanted: number,
): number {
  let start = Math.max(0, Math.ceil(wanted));
  for (const other of [...others].sort((a, b) => a.start - b.start)) {
    const end = other.start + other.duration;
    if (other.duration > 0 && start < end && other.start < start + duration) start = Math.ceil(end);
  }
  return start;
}

/**
 * Imported tracks cleaned up: items that do not fit their track's kind are dropped (audio items
 * only on audio tracks, anything else but spacers only on animation tracks) and animation tracks
 * come before audio tracks (stable within each kind). Rows and kinds stay in step.
 */
export function cleanTracks<T extends { kind: string }>(
  rows: readonly (readonly T[])[],
  kinds: readonly TrackKind[],
): { rows: T[][]; kinds: TrackKind[] } {
  const entries = rows.map((row, i) => {
    const kind = kinds[i] ?? 'animation';
    return {
      kind,
      row: row.filter(
        item => item.kind === 'spacer' || (item.kind === 'audio') === (kind === 'audio'),
      ),
    };
  });
  const ordered = [
    ...entries.filter(e => e.kind === 'animation'),
    ...entries.filter(e => e.kind === 'audio'),
  ];
  return { rows: ordered.map(e => e.row), kinds: ordered.map(e => e.kind) };
}

/**
 * What to do with the clips when the time moves: start the cues whose clip was not sounding
 * (all of them when `force`), silence the clips that stopped sounding (all silent ones when
 * `force`). Clips that go on sounding are left alone, as every start is audible.
 */
export function audioActions(
  sounding: ReadonlySet<string>,
  cues: readonly AudioCue[],
  ids: readonly string[],
  force: boolean,
): { play: AudioCue[]; silence: string[] } {
  const cued = new Set(cues.map(cue => cue.id));
  return {
    play: cues.filter(cue => force || !sounding.has(cue.id)),
    silence: ids.filter(id => !cued.has(id) && (force || sounding.has(id))),
  };
}

/**
 * A variant of file name `name` that `taken` does not hold: "click (2).wav", "click (3).wav", …
 * (the number goes before the extension; names without one get it at the end).
 */
export function uniqueFileName(name: string, taken: (name: string) => boolean): string {
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})${ext}`;
    if (!taken(candidate)) return candidate;
  }
}
