// Ported from legacy/Embroidery-Maker.html renderPanel (the brush, eraser and bucket branches), the pBrush, pEraser and data-bmode handlers (the original MVP, GPL-3.0-or-later)
import { Palette, Rich, Seg, Slider } from '../components/controls';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { applyColor } from './objectActions';

type PaintTool = 'brush' | 'eraser' | 'bucket';

const MODES = [
  ['fill', strings.paint.fill],
  ['erase', strings.paint.erase],
] as const;

export function PaintPanels({ tool }: { tool: PaintTool }) {
  const color = useEditor((s) => s.color);
  const brush = useEditor((s) => s.brush);
  const eraser = useEditor((s) => s.eraser);
  const mode = useEditor((s) => s.bucketMode);
  const { setBrush, setEraser, setBucketMode } = useEditor.getState();
  const pick = <Palette name="main" value={color} onPick={(c, p) => applyColor('main', c, p)} />;

  if (tool === 'brush')
    return (
      <>
        <h3>{strings.tools.brush}</h3>
        <p className="tip">
          <Rich text={strings.paint.brushTip} />
        </p>
        <h4>{strings.panel.color}</h4>
        {pick}
        <Slider
          id="pBrush"
          label={strings.paint.brushSize}
          min={1.5}
          max={20}
          step={0.5}
          value={brush}
          out={strings.panel.mm(brush)}
          onInput={setBrush}
        />
        <p className="tip small">{strings.paint.brushThin}</p>
      </>
    );
  if (tool === 'eraser')
    return (
      <>
        <h3>{strings.tools.eraser}</h3>
        <p className="tip">{strings.paint.eraserTip}</p>
        <Slider
          id="pEraser"
          label={strings.paint.eraserSize}
          min={2}
          max={40}
          step={1}
          value={eraser}
          out={strings.panel.mm(eraser)}
          onInput={setEraser}
        />
        <p className="tip small">
          <Rich text={strings.paint.eraserNote} />
        </p>
      </>
    );
  return (
    <>
      <h3>{strings.paint.bucketTitle}</h3>
      <Seg options={MODES} value={mode} onChange={setBucketMode} />
      <p className="tip">{mode === 'erase' ? strings.paint.eraseTip : strings.paint.fillTip}</p>
      {mode === 'erase' ? null : (
        <>
          <h4>{strings.panel.color}</h4>
          {pick}
        </>
      )}
    </>
  );
}
