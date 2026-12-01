// Ported from legacy/Embroidery-Maker.html renderPanel (the "Add a shape" branch), newShape (the original MVP, GPL-3.0-or-later)
import { newShape } from '../canvas/objects';
import { Palette, ShapeGallery } from '../components/controls';
import { hoopById } from '../doc/model';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { applyColor, setShapeCat } from './objectActions';

export function AddShapePanel() {
  const cat = useEditor((s) => s.shapeCat);
  const color = useEditor((s) => s.color);
  const setTool = useEditor((s) => s.setTool);
  const add = (kind: string) => {
    const s = useEditor.getState();
    s.addObject(newShape(kind, hoopById(s.doc.hoop), s.color));
  };
  return (
    <>
      <h3>{strings.shape.addTitle}</h3>
      <p className="tip">{strings.shape.addTip}</p>
      <button className="bigbtn" onClick={() => setTool('pen')}>
        {strings.shape.draw}
      </button>
      <ShapeGallery active={null} cat={cat} onCat={setShapeCat} onPick={add} />
      <h4>{strings.panel.color}</h4>
      <Palette name="main" value={color} onPick={(c, p) => applyColor('main', c, p)} />
    </>
  );
}
