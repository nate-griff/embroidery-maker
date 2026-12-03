// Ported from legacy/Embroidery-Maker.html tools nav, setTool, newText (the original MVP, GPL-3.0-or-later)
import { INKSTITCH_CATALOG } from '@em/engine';
import { Fragment, useEffect, useRef } from 'react';
import { canvasMeasurer } from '../canvas/textLayout';
import { ensureFont } from '../canvas/fonts';
import { newText } from '../canvas/objects';
import { hoopById } from '../doc/model';
import { useEditor, type ToolId } from '../state/store';
import { strings } from '../strings';
import { toolIcons } from './icons';

/** Longest Add words waits for the font before measuring with whatever face is ready. */
const FONT_WAIT_MS = 1500;

const ADD = new Set<ToolId>(['picture', 'trace', 'text', 'shape', 'templates']);
// Legacy order; a rule comes after the entries named here.
const TOOLS: (ToolId & keyof typeof strings.tools)[] = [
  'select',
  'picture',
  'trace',
  'text',
  'shape',
  'brush',
  'eraser',
  'templates',
  'layers',
  'bucket',
];
const RULE_AFTER = new Set<ToolId>(['select', 'shape', 'templates']);

export function Toolbar() {
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);

  const adding = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Legacy has every font loaded before the first click. Here the font loads on demand, so wait
  // for it (fitText measures the words, and a fallback-face measurement shrinks them), but only
  // so long: a stalled font must not stop Add words, and the font epoch re-measures later.
  const addWords = async () => {
    if (adding.current) return; // one add at a time: taps while it waits do nothing
    adding.current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        ensureFont(INKSTITCH_CATALOG.defaultFont),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, FONT_WAIT_MS);
        }),
      ]);
      if (!mounted.current) return;
      const s = useEditor.getState();
      s.addObject(newText(hoopById(s.doc.hoop), s.color, canvasMeasurer()));
      // Legacy newText: focus the words box and select "Your words" so typing replaces it.
      setTimeout(() => {
        const box = document.getElementById('pText') as HTMLTextAreaElement | null;
        if (box) {
          box.focus();
          box.select();
        }
      }, 60);
    } finally {
      clearTimeout(timer);
      adding.current = false;
    }
  };

  const pick = (t: ToolId) => {
    if (t === 'text') {
      void addWords();
      return;
    }
    setTool(t);
  };

  return (
    <nav className="tools" id="tools">
      {TOOLS.map((t) => (
        <Fragment key={t}>
          <button
            className={`tool${ADD.has(t) ? ' add' : ''}${tool === t ? ' on' : ''}`}
            data-tool={t}
            onClick={() => pick(t)}
          >
            {toolIcons[t]}
            {strings.tools[t]}
          </button>
          {RULE_AFTER.has(t) && <hr />}
        </Fragment>
      ))}
    </nav>
  );
}
