// Ported from legacy/Embroidery-Maker.html stagewrap markup (board, est button, zoombar) (the original MVP, GPL-3.0-or-later)
import { useEffect, useRef } from 'react';
import { Editor } from '../canvas/Editor';
import { setE2EEditor } from '../e2eHooks';
import { installKeyboard } from '../keyboard';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { EstimateBar } from './EstimateBar';

// Task 8 wires the export screen to the estimate bar
const noop = () => {};

export function CanvasStage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const grid = useEditor((s) => s.grid);
  const setGrid = useEditor((s) => s.setGrid);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const editor = new Editor(canvas);
    editorRef.current = editor;
    if (__E2E__) setE2EEditor(editor, canvas);
    const removeKeys = installKeyboard(window, () => editor.busy);
    return () => {
      removeKeys();
      if (__E2E__) setE2EEditor(null, null);
      editor.destroy();
      editorRef.current = null;
    };
  }, []);

  return (
    <div className="stagewrap">
      <canvas id="board" ref={canvasRef} />
      <EstimateBar onOpenExport={noop} />
      <div className="zoombar">
        <button
          id="zGrid"
          className={grid ? 'txt on' : 'txt'}
          aria-pressed={grid}
          onClick={() => setGrid(!grid)}
        >
          {strings.zoom.grid}
        </button>
        <button
          id="zOut"
          aria-label={strings.zoom.outLabel}
          onClick={() => editorRef.current?.zoomOut()}
        >
          {strings.zoom.out}
        </button>
        <button id="zFit" className="txt" onClick={() => editorRef.current?.fit()}>
          {strings.zoom.fit}
        </button>
        <button
          id="zIn"
          aria-label={strings.zoom.inLabel}
          onClick={() => editorRef.current?.zoomIn()}
        >
          {strings.zoom.in}
        </button>
      </div>
    </div>
  );
}
