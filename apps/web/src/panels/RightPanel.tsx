// Ported from legacy/Embroidery-Maker.html renderPanel (which panel shows, and the locked line) (the original MVP, GPL-3.0-or-later)
import { isBitmap, isShape, isStitches, isText } from '../doc/model';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { AddShapePanel } from './AddShapePanel';
import { DesignPanel } from './DesignPanel';
import { LayersPanel } from './LayersPanel';
import { MultiPanel } from './MultiPanel';
import { PaintPanels } from './PaintPanels';
import { PenPanel } from './PenPanel';
import { PicturePanel } from './PicturePanel';
import { toggleFlag } from './objectActions';
import { ShapePanel } from './ShapePanel';
import { StitchesPanel } from './StitchesPanel';
import { TemplatesPanel } from './TemplatesPanel';
import { TextPanel } from './TextPanel';

export function RightPanel() {
  const tool = useEditor((s) => s.tool);
  const sel = useEditor((s) => s.sel);
  const multi = useEditor((s) => s.multi);
  const o = useEditor((s) =>
    s.sel !== null ? s.doc.objects.find((q) => q.id === s.sel) : undefined,
  );

  let body;
  if (tool === 'shape') body = <AddShapePanel />;
  else if (tool === 'pen') body = <PenPanel />;
  else if (tool === 'layers') body = <LayersPanel />;
  else if (tool === 'templates') body = <TemplatesPanel />;
  else if (tool === 'brush' || tool === 'eraser' || tool === 'bucket')
    body = <PaintPanels tool={tool} />;
  else if (multi.length) body = <MultiPanel />;
  else if (o && isText(o)) body = <TextPanel id={o.id} />;
  else if (o && isShape(o)) body = <ShapePanel id={o.id} />;
  else if (o && isBitmap(o)) body = <PicturePanel key={o.id} id={o.id} />;
  else if (o && isStitches(o)) body = <StitchesPanel key={o.id} id={o.id} />;
  else body = <DesignPanel />;

  const locked = o && tool !== 'layers' && (o as { locked?: boolean }).locked;
  return (
    <aside className="panel" id="panel">
      {locked && sel !== null && (
        <p className="warn" style={{ marginTop: 0 }}>
          {strings.panel.lockedBefore}
          <button className="btn" onClick={() => toggleFlag(sel, 'locked')}>
            {strings.panel.unlock}
          </button>
        </p>
      )}
      {body}
    </aside>
  );
}
