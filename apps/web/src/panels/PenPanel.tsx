// Ported from legacy/Embroidery-Maker.html renderPanel (the pen branch), penundo, pencancel, penfinish (the original MVP, GPL-3.0-or-later)
import { Palette } from '../components/controls';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { applyColor } from './objectActions';

export function PenPanel() {
  const count = useEditor((s) => s.pen.length);
  const smooth = useEditor((s) => s.penSmooth);
  const color = useEditor((s) => s.color);
  // actions are stable store members: select them rather than read getState() while rendering (#28)
  const setPenSmooth = useEditor((s) => s.setPenSmooth);
  const undoPenPoint = useEditor((s) => s.undoPenPoint);
  const cancelPen = useEditor((s) => s.cancelPen);
  const finishPen = useEditor((s) => s.finishPen);
  return (
    <>
      <h3>{strings.shape.penTitle}</h3>
      <p className="tip">
        {strings.shape.penTipBefore}
        <b>{strings.shape.penTipBold}</b>
      </p>
      <label className="check">
        <input
          type="checkbox"
          id="pPenSmooth"
          checked={smooth}
          onChange={(e) => setPenSmooth(e.target.checked)}
        />{' '}
        {strings.shape.smooth}
      </label>
      <div className="acts">
        <button className="act" disabled={!count} onClick={undoPenPoint}>
          {strings.shape.penUndo}
        </button>
        <button className="act" onClick={cancelPen}>
          {strings.shape.penCancel}
        </button>
        <button
          className="act primary"
          style={{ gridColumn: 'span 2' }}
          disabled={count < 3}
          onClick={finishPen}
        >
          {strings.shape.penFinish}
        </button>
      </div>
      <h4>{strings.panel.color}</h4>
      <Palette name="main" value={color} onPick={(c, p) => applyColor('main', c, p)} />
    </>
  );
}
