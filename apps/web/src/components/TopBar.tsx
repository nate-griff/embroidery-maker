// Ported from legacy/Embroidery-Maker.html top bar, saveBtn, openFile, newBtn (the original MVP, GPL-3.0-or-later)
import { useRef } from 'react';
import { addStitchFile } from '../doc/stitchFile';
import { openAccept, openKind } from '../doc/openTypes';
import { importNoteText } from '../plan/wording';
import { download, safeName } from '../doc/download';
import { DesignFileError, parseDesign, serializeDesign } from '../doc/file';
import { openExport } from '../export/open';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { offerPicture } from '../wizard/dropIn';
import { topIcons } from './icons';

/** How long "Design opened" stays alone before the import notes replace it. */
const NOTE_DELAY_MS = 1600;

/** The largest file of no known kind that Open still tries as a design (a design with pictures). */
const MAX_GUESS_BYTES = 50 * 1024 * 1024;

/** The pending import-notes toast, cleared when another Open starts. */
let noteTimer: ReturnType<typeof setTimeout> | undefined;

export function TopBar() {
  const name = useEditor((s) => s.doc.name);
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const busy = useEditor((s) => s.busy);
  const fileRef = useRef<HTMLInputElement>(null);

  const onNew = () => {
    const s = useEditor.getState();
    if (s.doc.objects.length && !window.confirm(strings.top.newConfirm)) return;
    s.newDesign();
  };

  const onSave = () => {
    const s = useEditor.getState();
    download(
      new Blob([serializeDesign(s.doc)], { type: 'application/json' }),
      `${safeName(s.doc.name)}.json`,
    );
    s.showToast(strings.top.saved);
  };

  const onOpen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    clearTimeout(noteTimer);
    const s = useEditor.getState();
    const kind = openKind(f);
    if (kind === 'stitches') {
      await addStitchFile(f);
      return;
    }
    if (kind === 'picture') {
      offerPicture(f);
      return;
    }
    // A file of no known kind may still be a design that lost its .json on the way (say
    // "rose.json.txt"), so a small text file is tried as one before it is refused.
    if (kind === 'unsupported' && !(f.size <= MAX_GUESS_BYTES && /^(text\/|$)/.test(f.type))) {
      s.showToast(strings.file.unsupported);
      return;
    }
    try {
      const { doc, notes } = parseDesign(await f.text());
      s.loadDoc(doc, { history: true });
      s.showToast(strings.top.opened);
      // The toast holds one message, so what the import changed follows once "opened" has been seen.
      const words = [...new Set(notes.map(importNoteText).filter((t): t is string => t !== null))];
      if (words.length) {
        noteTimer = setTimeout(
          () => useEditor.getState().showToast(words.join(' ')),
          NOTE_DELAY_MS,
        );
      }
    } catch (err) {
      if (!(err instanceof DesignFileError)) console.error(err);
      s.showToast(
        kind === 'unsupported'
          ? strings.file.unsupported
          : err instanceof DesignFileError
            ? err.message
            : strings.file.openError,
      );
    }
  };

  return (
    <div className="topbar">
      <span className="brand">{strings.top.brand}</span>
      <input
        className="name"
        id="name"
        value={name}
        aria-label={strings.top.nameLabel}
        title={strings.top.nameLabel}
        onChange={(e) => useEditor.getState().setName(e.target.value)}
      />
      <button
        className="tb"
        id="undo"
        title={strings.top.undoTitle}
        disabled={!canUndo || busy}
        onClick={() => useEditor.getState().undo()}
      >
        {topIcons.undo}
        <span className="lbl">{strings.top.undo}</span>
      </button>
      <button
        className="tb"
        id="redo"
        title={strings.top.redoTitle}
        disabled={!canRedo || busy}
        onClick={() => useEditor.getState().redo()}
      >
        {topIcons.redo}
        <span className="lbl">{strings.top.redo}</span>
      </button>
      <span className="spacer"></span>
      <button className="tb" id="newBtn" onClick={onNew}>
        {topIcons.new}
        <span className="lbl">{strings.top.new}</span>
      </button>
      <button className="tb" id="openBtn" onClick={() => fileRef.current?.click()}>
        {topIcons.open}
        <span className="lbl">{strings.top.open}</span>
      </button>
      <button className="tb" id="saveBtn" onClick={onSave}>
        {topIcons.save}
        <span className="lbl">{strings.top.save}</span>
      </button>
      <button className="tb primary" id="exportBtn" onClick={openExport}>
        {topIcons.export}
        <span className="lbl long">{strings.top.export}</span>
        <span className="lbl short">{strings.top.exportShort}</span>
      </button>
      <input
        type="file"
        id="openFile"
        ref={fileRef}
        accept={openAccept()}
        hidden
        onChange={(e) => void onOpen(e)}
      />
    </div>
  );
}
