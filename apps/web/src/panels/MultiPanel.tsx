// Ported from legacy/Embroidery-Maker.html renderPanel (the multi-selection branch), align / gcenter / gdup / gfront / gback handlers (the original MVP, GPL-3.0-or-later)
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { align, centerGroup, reorder, type AlignKind } from './objectActions';

const ALIGN: readonly (readonly [AlignKind, string])[] = [
  ['left', strings.multi.left],
  ['hcenter', strings.multi.hcenter],
  ['right', strings.multi.right],
  ['top', strings.multi.top],
  ['vcenter', strings.multi.vcenter],
  ['bottom', strings.multi.bottom],
];

export function MultiPanel() {
  const multi = useEditor((s) => s.multi);
  const duplicate = useEditor((s) => s.duplicateSelected);
  const del = useEditor((s) => s.deleteSelected);
  const clearSel = useEditor((s) => s.clearSel);
  return (
    <>
      <h3>{strings.multi.title(multi.length)}</h3>
      <p className="tip small">{strings.multi.tip}</p>
      <h4>{strings.multi.align}</h4>
      <div className="grid3">
        {ALIGN.map(([k, label]) => (
          <button key={k} className="opt" data-align={k} onClick={() => align(k)}>
            {label}
          </button>
        ))}
      </div>
      <button className="bigbtn" onClick={centerGroup}>
        {strings.multi.center}
      </button>
      <div className="acts">
        <button className="act" onClick={duplicate}>
          {strings.multi.copy}
        </button>
        <button className="act" onClick={() => reorder(multi, 'front')}>
          {strings.multi.front}
        </button>
        <button className="act" onClick={() => reorder(multi, 'back')}>
          {strings.multi.back}
        </button>
        <button className="act" onClick={clearSel}>
          {strings.multi.none}
        </button>
        <button className="act danger" onClick={del}>
          {strings.multi.del}
        </button>
      </div>
    </>
  );
}
