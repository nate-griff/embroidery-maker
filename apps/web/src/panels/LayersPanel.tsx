// Ported from legacy/Embroidery-Maker.html renderPanel (the Layers branch), layer click and change handlers (the original MVP, GPL-3.0-or-later)
import { rgbCSS } from '../components/format';
import { shapeLabel } from '../components/controls';
import { isShape, isText, type DesignObject, type RGB } from '../doc/model';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { moveLayer, toggleFlag } from './objectActions';

const svgProps = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2 };

const Eye = ({ on }: { on: boolean }) =>
  on ? (
    <svg {...svgProps}>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ) : (
    <svg {...svgProps}>
      <path d="M3 3l18 18M10.6 6.1A10 10 0 0112 6c6 0 10 6 10 6a17 17 0 01-3.2 3.8M6.5 7.6A17 17 0 002 12s4 6 10 6a9.6 9.6 0 004.3-1" />
    </svg>
  );

const Lock = ({ on }: { on: boolean }) =>
  on ? (
    <svg {...svgProps}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 018 0v4" />
    </svg>
  ) : (
    <svg {...svgProps}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 017.5-2" />
    </svg>
  );

export function layerName(q: DesignObject): string {
  if (isText(q)) return `“${(q.text || '').slice(0, 20).replace(/\n/g, ' ')}”`;
  if (isShape(q)) return shapeLabel(q.kind);
  const names = strings.layers as Record<string, unknown>;
  const label = names[q.type];
  if (typeof label === 'string') return label;
  return typeof q.name === 'string' ? q.name : q.type;
}

function swatchColors(q: DesignObject): RGB[] {
  if (isShape(q)) return [q.filled ? q.color : q.outlineColor];
  if (isText(q)) return [q.filled === false ? q.outlineColor : q.color];
  return [];
}

export function LayersPanel() {
  const objects = useEditor((s) => s.doc.objects);
  const sel = useEditor((s) => s.sel);
  const multi = useEditor((s) => s.multi);
  const setSel = useEditor((s) => s.setSel);
  const setTool = useEditor((s) => s.setTool);
  const picked = new Set(multi.length ? multi : sel !== null ? [sel] : []);
  const flags = (q: DesignObject) => q as { hidden?: boolean; locked?: boolean };
  return (
    <>
      <h3>{strings.layers.title}</h3>
      <p className="tip small">{strings.layers.tip}</p>
      {objects.length ? null : <p className="tip">{strings.layers.empty}</p>}
      <div className="layers">
        {[...objects].reverse().map((q) => {
          const on = picked.has(q.id),
            { hidden, locked } = flags(q);
          return (
            <div
              key={q.id}
              className={'layer' + (on ? ' on' : '') + (hidden ? ' dim' : '')}
              data-layer={q.id}
              onClick={(e) => {
                if ((e.target as Element).closest('button, input')) return;
                setSel([q.id]);
                setTool('select', true);
              }}
            >
              <input
                type="checkbox"
                data-lsel={q.id}
                checked={on}
                aria-label={strings.layers.pick}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(q.id);
                  else next.delete(q.id);
                  setSel([...next]);
                }}
              />
              <span className="lsw">
                {swatchColors(q).map((c, i) => (
                  <i key={i} style={{ background: rgbCSS(c) }} />
                ))}
              </span>
              <span className="lname">{layerName(q)}</span>
              <button
                className="lb"
                data-lmove="up"
                data-id={q.id}
                title={strings.layers.up}
                onClick={() => moveLayer(q.id, 'up')}
              >
                ▲
              </button>
              <button
                className="lb"
                data-lmove="down"
                data-id={q.id}
                title={strings.layers.down}
                onClick={() => moveLayer(q.id, 'down')}
              >
                ▼
              </button>
              <button
                className="lb"
                data-lhide={q.id}
                title={hidden ? strings.layers.show : strings.layers.hide}
                onClick={() => toggleFlag(q.id, 'hidden')}
              >
                <Eye on={!hidden} />
              </button>
              <button
                className={'lb' + (locked ? ' locked' : '')}
                data-llock={q.id}
                title={locked ? strings.layers.unlock : strings.layers.lock}
                onClick={() => toggleFlag(q.id, 'locked')}
              >
                <Lock on={!!locked} />
              </button>
            </div>
          );
        })}
      </div>
      {objects.length > 1 && (
        <button
          className="bigbtn"
          onClick={() => {
            setSel(objects.filter((q) => !flags(q).hidden && !flags(q).locked).map((q) => q.id));
            setTool('select', true);
          }}
        >
          {strings.layers.pickAll}
        </button>
      )}
    </>
  );
}
