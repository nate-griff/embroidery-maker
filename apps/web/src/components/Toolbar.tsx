// Ported from legacy/Embroidery-Maker.html tools nav, setTool, newText (the original MVP, GPL-3.0-or-later)
import { Fragment } from 'react';
import { canvasMeasurer } from '../canvas/textLayout';
import { ensureFont } from '../canvas/fonts';
import { newText } from '../canvas/objects';
import { hoopById } from '../doc/model';
import { useEditor, type ToolId } from '../state/store';
import { strings } from '../strings';
import { toolIcons } from './icons';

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

  const pick = (t: ToolId) => {
    if (t === 'text') {
      // Legacy has every font loaded before the first click. Here the font loads on demand, so
      // wait for it: fitText measures the words, and a fallback-face measurement shrinks them.
      void ensureFont('fredoka').then(() => {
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
      });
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
