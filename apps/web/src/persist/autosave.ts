// Ported from legacy/Embroidery-Maker.html autosave and the restore at startup (the original MVP, GPL-3.0-or-later)
import { parseDesign, serializeDesign } from '../doc/file';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import type { KV } from './idb';

const KEY = 'design.current';

export function startAutosave(
  kv: KV | null,
  opts: { delayMs?: number; win?: Window } = {},
): { flush(): Promise<void>; stop(): void } {
  const delay = opts.delayMs ?? 700;
  const win = opts.win ?? window;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  let chain: Promise<void> = Promise.resolve();

  const save = async () => {
    const { doc, setSaveFailed } = useEditor.getState();
    try {
      if (!kv) throw new Error('no storage');
      await kv.set(KEY, serializeDesign(doc));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  };

  const flush = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!dirty) return chain;
    dirty = false;
    chain = chain.then(save);
    return chain;
  };

  const unsub = useEditor.subscribe((s, prev) => {
    if (s.version === prev.version) return;
    if (!kv) {
      s.setSaveFailed(true);
      return;
    }
    dirty = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), delay);
  });

  const onPageHide = () => void flush();
  const onVisibility = () => {
    if (win.document.visibilityState === 'hidden') void flush();
  };
  win.addEventListener('pagehide', onPageHide);
  win.document.addEventListener('visibilitychange', onVisibility);

  return {
    flush,
    stop() {
      unsub();
      if (timer) clearTimeout(timer);
      timer = null;
      dirty = false;
      win.removeEventListener('pagehide', onPageHide);
      win.document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}

/** Open the last design, if one was saved and has objects. Never throws. */
export async function restoreDesign(
  kv: KV | null,
  cancelled: () => boolean = () => false,
): Promise<boolean> {
  if (!kv) return false;
  try {
    const text = await kv.get(KEY);
    if (!text || cancelled()) return false;
    const doc = parseDesign(text);
    if (!doc.objects.length) return false;
    const { loadDoc, showToast } = useEditor.getState();
    loadDoc(doc);
    setTimeout(() => showToast(strings.welcomeBack), 400);
    return true;
  } catch {
    return false; // unreadable or corrupt: start fresh rather than block the app
  }
}
