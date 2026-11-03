/**
 * THE ONE PLACE A FILE LEAVES THE APP. Every "save this to disk" path in the UI goes through
 * `downloadFile`, so the browser-only part of exporting (object URLs, a synthetic <a> click, and
 * revoking the URL afterwards) exists exactly once.
 *
 * Invariants this file guards:
 *  - NOTHING here touches the DOM at module load. It is imported by pure modules and by tests that
 *    run in vitest's 'node' environment, where `document`, `URL.createObjectURL` and friends do not
 *    exist. The DOM is only read inside the default trigger, and only when it is actually there.
 *  - It NEVER throws. A download is a side effect at the edge of the app: a missing DOM, a blocked
 *    object URL or a hostile file name returns `false` instead of taking the caller down with it.
 *  - The file name is always sanitised: a name coming from a game id, a strategy name or an imported
 *    record can contain path separators, quotes or newlines, and none of those may reach `a.download`.
 */

/** Injection point for tests (and for any future "save as" that is not an <a> click). */
export type DownloadTrigger = (fileName: string, blob: Blob) => void;

/** Long enough for `21-replay-<stamp>-<score>-<id>.zip`, short enough for every real filesystem. */
const MAX_FILE_NAME = 120;

const TEXT_MIME = 'text/plain;charset=utf-8';
const BINARY_MIME = 'application/octet-stream';

/**
 * A file name that is safe on every platform: no path separators, no spaces, no control characters,
 * no Windows-reserved punctuation, no runs of separators, never empty.
 */
export function safeFileName(raw: string): string {
  const text = typeof raw === 'string' ? raw : '';
  const cleaned = text
    .replace(/[\\/]+/g, '-')
    // Whitespace becomes a separator BEFORE control characters are dropped: a tab or a newline in a
    // pasted name is a word break, not a character to delete silently.
    .replace(/\s+/g, '-')
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+/, '');
  const trimmed = cleaned.slice(0, MAX_FILE_NAME).replace(/[-.]+$/, '');
  return trimmed.length > 0 ? trimmed : 'download';
}

/** True only when a real browser document AND object URLs are available. */
function hasDom(): boolean {
  try {
    return (
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    );
  } catch {
    return false;
  }
}

function toBlob(data: Blob | string | Uint8Array, mime?: string): Blob | null {
  try {
    if (typeof Blob === 'undefined') return null;
    if (data instanceof Blob) return data;
    if (typeof data === 'string') return new Blob([data], { type: mime ?? TEXT_MIME });
    // Copy into a plain ArrayBuffer: the caller may hand us a view onto a shared or larger buffer,
    // and only the view's own bytes belong in the file.
    const bytes = new Uint8Array(data.length);
    bytes.set(data);
    return new Blob([bytes], { type: mime ?? BINARY_MIME });
  } catch {
    return null;
  }
}

/** The real browser download: an object URL, a click, and a revoke a second later. */
function domTrigger(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Hand `data` to the user as a file. Returns false (never throws) when there is no DOM to click in,
 * when the data cannot be wrapped in a Blob, or when the trigger itself fails.
 */
export function downloadFile(fileName: string, data: Blob | string | Uint8Array, mime?: string, trigger?: DownloadTrigger): boolean {
  const name = safeFileName(fileName);
  const blob = toBlob(data, mime);
  if (blob === null) return false;
  const run = trigger ?? (hasDom() ? domTrigger : null);
  if (run === null) return false;
  try {
    run(name, blob);
    return true;
  } catch {
    return false;
  }
}
