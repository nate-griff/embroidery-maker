// Ported from legacy/Embroidery-Maker.html pal, slider, shapeIcon, shapeLabel, shapeGallery, shapeSVG, stitchPick, rotSlider, actions (the original MVP, GPL-3.0-or-later)
import { Fragment, type ReactNode } from 'react';
import { fontFamilyOf } from '@em/engine';
import { BASIC_OLD, libBox, SH, SHAPE_CATS } from '../canvas/shapes';
import {
  COLORS,
  type BitmapObject,
  type DesignObject,
  type RGB,
  type ShapeObject,
  type TextObject,
} from '../doc/model';
import { centerLeftRight, centerOnHoop, editObject, flip, reorder } from '../panels/objectActions';
import { useEditor } from '../state/store';
import { strings } from '../strings';
import { shapeLabel } from '../doc/layerName';
import { colorName } from './colorName';
import { hex, rgbCSS, sameRGB, unhex } from './format';

/** Text with **bold** runs, for the tips that carry bold words. */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/\*\*(.+?)\*\*/)
        .map((part, i) => (i % 2 ? <b key={i}>{part}</b> : <Fragment key={i}>{part}</Fragment>))}
    </>
  );
}

export function Palette({
  name,
  value,
  onPick,
  mini,
}: {
  name: string;
  value: RGB | undefined;
  /** `fromPicker` is true while dragging the custom colour input (drags coalesce into one undo step). */
  onPick: (c: RGB, fromPicker: boolean) => void;
  mini?: boolean;
}) {
  const inList = COLORS.some((c) => sameRGB(c, value));
  const custom = !!value && !inList;
  return (
    <div className={'pal' + (mini ? ' mini' : '')} data-pal={name}>
      {COLORS.map((c) => (
        <button
          key={c.join(',')}
          className={'sw' + (sameRGB(c, value) ? ' on' : '')}
          data-rgb={c.join(',')}
          style={{ background: rgbCSS(c) }}
          title={colorName(c)}
          aria-label={colorName(c)}
          onClick={() => onPick([...c], false)}
        />
      ))}
      <label
        className={'sw custom' + (custom ? ' on' : '')}
        title={strings.panel.moreColors}
        style={custom ? { background: rgbCSS(value) } : undefined}
      >
        +
        <input
          type="color"
          data-custom={name}
          value={hex(value ?? [0, 0, 0])}
          onChange={(e) => onPick(unhex(e.target.value), true)}
        />
      </label>
    </div>
  );
}

/**
 * A labelled range. Legacy has no separate commit step: edits coalesce by history key and the
 * 1500 ms window, so the caller keys its `change` call and this only reports values.
 */
export function Slider({
  id,
  label,
  min,
  max,
  step,
  value,
  out,
  onInput,
}: {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  out: string;
  onInput: (v: number) => void;
}) {
  return (
    <>
      <h4>{label}</h4>
      <div className="row">
        <input
          type="range"
          id={id}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onInput(+e.target.value)}
        />
        <output id={id + 'Out'}>{out}</output>
      </div>
    </>
  );
}

export function Seg<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg">
      {options.map(([k, label]) => (
        <button
          key={k}
          className={'opt' + (k === value ? ' on' : '')}
          data-val={k}
          onClick={() => onChange(k)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// Small SVG outlines for the simple code-drawn shapes (legacy shapeSVG).
function shapeSVG(kind: string): string {
  const w = 20,
    h = kind === 'banner' ? 8 : 20;
  const P = (x: number, y: number) => `${(x * w).toFixed(1)},${(y * h).toFixed(1)}`;
  const poly = (pts: [number, number][]) => 'M' + pts.map((p) => P(p[0], p[1])).join('L') + 'Z';
  switch (kind) {
    case 'circle':
      return 'M-10,0A10,10 0 1,0 10,0A10,10 0 1,0 -10,0Z';
    case 'square':
      return 'M-10,-10H10V10H-10Z';
    case 'rounded':
      return 'M-6,-10H6Q10,-10 10,-6V6Q10,10 6,10H-6Q-10,10 -10,6V-6Q-10,-10 -6,-10Z';
    case 'triangle':
      return poly([
        [0, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ]);
    case 'diamond':
      return poly([
        [0, -0.5],
        [0.5, 0],
        [0, 0.5],
        [-0.5, 0],
      ]);
    case 'banner':
      return poly([
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.38, 0],
        [0.5, 0.5],
        [-0.5, 0.5],
        [-0.38, 0],
      ]);
    case 'star': {
      const pts: [number, number][] = [];
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.2 : 0.5,
          a = -Math.PI / 2 + (i * Math.PI) / 5;
        pts.push([r * Math.cos(a), r * Math.sin(a) + 0.05]);
      }
      return poly(pts);
    }
    case 'heart':
      return `M${P(0, 0.5)}C${P(-0.1, 0.35)} ${P(-0.5, 0.1)} ${P(-0.5, -0.15)}C${P(-0.5, -0.42)} ${P(-0.15, -0.55)} ${P(0, -0.3)}C${P(0.15, -0.55)} ${P(0.5, -0.42)} ${P(0.5, -0.15)}C${P(0.5, 0.1)} ${P(0.1, 0.35)} ${P(0, 0.5)}Z`;
  }
  return '';
}

function ShapeIcon({ kind }: { kind: string }) {
  const lib = SH[kind];
  if (lib) {
    const [x0, y0, x1, y1] = libBox(kind),
      m = 4;
    return (
      <svg viewBox={`${x0 - m} ${y0 - m} ${x1 - x0 + 2 * m} ${y1 - y0 + 2 * m}`}>
        {lib.rule === 'evenodd' ? (
          <path d={lib.d} fillRule="evenodd" fill="currentColor" />
        ) : (
          lib.d.split(/(?=M)/).map((d, i) => <path key={i} d={d} fill="currentColor" />)
        )}
      </svg>
    );
  }
  if (kind === 'custom')
    return (
      <svg viewBox="0 0 24 24">
        <path d="M4 18L8 5l7 3 5 9-9 3z" fill="currentColor" />
      </svg>
    );
  return (
    <svg viewBox="-12 -12 24 24">
      <path d={shapeSVG(kind)} fill="currentColor" />
    </svg>
  );
}

export function ShapeGallery({
  active,
  cat,
  onCat,
  onPick,
}: {
  active: string | null;
  cat: string;
  onCat: (cat: string) => void;
  onPick: (kind: string) => void;
}) {
  const kinds = [
    ...(cat === 'basic' ? BASIC_OLD.map((b) => b[0]) : []),
    ...Object.keys(SH).filter((k) => SH[k]!.cat === cat),
  ];
  return (
    <>
      <div className="cats">
        {SHAPE_CATS.map(([k, l]) => (
          <button key={k} className={'opt' + (cat === k ? ' on' : '')} onClick={() => onCat(k)}>
            {l}
          </button>
        ))}
      </div>
      <div className="grid4">
        {kinds.map((k) => (
          <button
            key={k}
            className={'opt shapebtn' + (active === k ? ' on' : '')}
            data-kind={k}
            title={shapeLabel(k)}
            onClick={() => onPick(k)}
          >
            <ShapeIcon kind={k} />
            <span>{shapeLabel(k)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

const STITCH_OPTIONS = ['auto', 'satin', 'fill', 'outline', 'applique'] as const;
const DENSITY_OPTIONS = ['light', 'normal', 'dense'] as const;

/** Stitches and Density pickers, stored on the object (legacy stitchPick). */
export function StitchPick({ o }: { o: TextObject | ShapeObject | BitmapObject }) {
  // #119: "Sews best" letters sew as their author digitized them, whatever Satin, Fill or Density
  // say; only Outline changes them (a running line round each letter). So those choices are left
  // out, and a stored Satin or Fill shows as Auto, which is what it sews as.
  const digitized = o.type === 'text' && fontFamilyOf(o.font) === 'inkstitch';
  const stitch = digitized && o.stitch !== 'outline' ? 'auto' : (o.stitch ?? 'auto');
  const density = o.density ?? 'normal';
  const options = digitized
    ? (['auto', 'outline'] as const)
    : STITCH_OPTIONS.filter((k) => k !== 'applique' || o.type !== 'text');
  return (
    <>
      <h4>{strings.stitch.title}</h4>
      <Seg
        options={options.map((k) => [k, strings.stitch[k]] as const)}
        value={stitch}
        onChange={(k) =>
          editObject<TextObject | ShapeObject | BitmapObject>(null, o.id, (q) => (q.stitch = k))
        }
      />
      <p className="tip small">
        {digitized && stitch === 'auto'
          ? strings.stitch.digitizedTip
          : strings.stitch[`${stitch}Tip`]}
      </p>
      {stitch !== 'outline' && !digitized && (
        <>
          <h4>{strings.stitch.density}</h4>
          <Seg
            options={DENSITY_OPTIONS.map((k) => [k, strings.stitch[k]] as const)}
            value={density}
            onChange={(k) =>
              editObject<TextObject | ShapeObject | BitmapObject>(
                null,
                o.id,
                (q) => (q.density = k),
              )
            }
          />
          <p className="tip small">{strings.stitch[`${density}Tip`]}</p>
        </>
      )}
    </>
  );
}

export function RotSlider({ o }: { o: DesignObject }) {
  return (
    <Slider
      id="pRot"
      label={strings.panel.turn}
      min={-180}
      max={180}
      step={1}
      value={o.rot as number}
      out={strings.panel.deg(o.rot as number)}
      onInput={(v) => editObject('rot' + o.id, o.id, (q) => ((q as { rot: number }).rot = v))}
    />
  );
}

/** Copy, Center, Flip (or Center left–right for words), Bring to front, Send to back, Delete. */
export function Acts({ o }: { o: DesignObject }): ReactNode {
  const duplicate = useEditor((s) => s.duplicateSelected);
  const del = useEditor((s) => s.deleteSelected);
  return (
    <div className="acts">
      <button className="act" onClick={duplicate}>
        {strings.acts.copy}
      </button>
      <button className="act" onClick={() => centerOnHoop(o.id)}>
        {strings.acts.center}
      </button>
      {o.type !== 'text' ? (
        <button className="act" onClick={() => flip(o.id)}>
          {strings.acts.flip}
        </button>
      ) : (
        <button className="act" onClick={() => centerLeftRight(o.id)}>
          {strings.acts.hcenter}
        </button>
      )}
      <button className="act" onClick={() => reorder([o.id], 'front')}>
        {strings.acts.front}
      </button>
      <button className="act" onClick={() => reorder([o.id], 'back')}>
        {strings.acts.back}
      </button>
      <button className="act danger" onClick={del}>
        {strings.acts.del}
      </button>
    </div>
  );
}
