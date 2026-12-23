// Ported from legacy/Embroidery-Maker.html renderPanel (the "Words" branch), panel input and click handlers, FABRICS.minLetter (the original MVP, GPL-3.0-or-later)
import { fontFamilyOf, tunedFabric } from '@em/engine';
import { pictureUnder } from '../canvas/knock';
import { fitText } from '../canvas/objects';
import { sharedMeasurer } from '../canvas/textLayout';
import { Acts, Palette, RotSlider, Seg, Slider, StitchPick } from '../components/controls';
import { legacyFace } from '../components/FontPicker';
import { inch, sameRGB } from '../components/format';
import { hoopById, isText, type ClearUnder, type TextObject } from '../doc/model';
import { fontColorsOf, fontLabel, pickerSections } from '../fonts/catalog';
import { previewUrl } from '../fonts/preview';
import { useEditor } from '../state/store';
import { useTuning } from '../state/tuning';
import { strings } from '../strings';
import { applyColor } from './objectActions';

type Mode = 'fill' | 'hollow' | 'both';
const LETTERS: readonly (readonly [Mode, string])[] = [
  ['fill', strings.text.filled],
  ['hollow', strings.text.outlined],
  ['both', strings.text.both],
];

const CLEAR: readonly (readonly [ClearUnder, string])[] = [
  ['box', strings.clearUnder.box],
  ['letters', strings.clearUnder.letters],
  ['keep', strings.clearUnder.keep],
];

/** The current letter style, and the button that opens the picker. */
function FontRow({ font }: { font: string }) {
  const count = pickerSections('all').reduce((n, s) => n + s.fonts.length, 0);
  const label = fontLabel(font);
  const face = legacyFace(font);
  const thin = pickerSections('all').some((s) =>
    s.fonts.some((f) => f.id === font && f.family === 'legacy' && f.bestLarge),
  );
  return (
    <>
      <button
        type="button"
        className="fontpick"
        data-act="fonts"
        onClick={() => useEditor.getState().openModal('fonts')}
      >
        {fontFamilyOf(font) === 'inkstitch' ? (
          <img className="fprev" src={previewUrl(font)} alt={label} />
        ) : (
          <span style={{ fontFamily: `'${face.fam}'`, fontWeight: face.weight }}>{label}</span>
        )}
        <small>{strings.fonts.count(count)}</small>
      </button>
      {thin && <p className="warnline">{strings.fonts.thin}</p>}
    </>
  );
}

export function TextPanel({ id }: { id: number }) {
  const o = useEditor((s) => s.doc.objects.find((q) => q.id === id));
  const hoopId = useEditor((s) => s.doc.hoop);
  const fabric = useEditor((s) => s.doc.fabric);
  const tuning = useTuning((s) => s.tuning);
  const under = useEditor((s) => {
    const i = s.doc.objects.findIndex((q) => q.id === id);
    return i > 0 && pictureUnder(s.doc.objects, i, sharedMeasurer());
  });
  if (!o || !isText(o)) return null;
  const hp = hoopById(hoopId);
  const edit = (
    key: string | null,
    fn: (q: TextObject, hoop: ReturnType<typeof hoopById>) => void,
  ) =>
    useEditor.getState().change(key, (doc) => {
      const q = doc.objects.find((z) => z.id === id);
      if (q && isText(q)) fn(q, hoopById(doc.hoop));
    });
  const filled = o.filled !== false;
  const mode: Mode = !o.outline ? 'fill' : filled ? 'both' : 'hollow';
  const small = o.size * 0.7 < tunedFabric(fabric, tuning).minLetter;
  const lines = (o.text.match(/\n/g) || []).length + 1;
  const arch = o.arch;
  const m = sharedMeasurer();
  // #68: only a "Sews best" font made in several colours offers its own colours
  const ownColors = fontFamilyOf(o.font) === 'inkstitch' ? fontColorsOf(o.font) : undefined;

  const setLetters = (k: Mode) =>
    edit(null, (q) => {
      q.filled = k !== 'hollow';
      q.outline = k !== 'fill';
      if (k === 'hollow' && q.outlineW < 1.2) q.outlineW = 1.5;
      if (
        k === 'hollow' &&
        sameRGB(q.outlineColor, [20, 20, 20]) &&
        !sameRGB(q.color, [250, 250, 250])
      )
        q.outlineColor = [...q.color];
    });
  const setArch = (v: number) =>
    edit(null, (q) => {
      q.arch = v;
      delete q.radius;
    });

  return (
    <>
      <h3>{strings.text.title}</h3>
      <textarea
        className="textin"
        id="pText"
        rows={Math.min(4, Math.max(1, lines))}
        placeholder={strings.text.placeholder}
        autoComplete="off"
        value={o.text}
        onChange={(e) =>
          edit('text' + id, (q, hoop) => {
            q.text = e.target.value;
            fitText(q, hoop, m);
          })
        }
      />
      <h4>{strings.text.letterStyle}</h4>
      <FontRow font={o.font} />
      <h4>{strings.text.letters}</h4>
      <Seg options={LETTERS} value={mode} onChange={setLetters} />
      {under && (
        <>
          <h4>{strings.clearUnder.title}</h4>
          <Seg
            options={CLEAR}
            value={o.clearUnder ?? 'keep'}
            onChange={(k) => edit(null, (q) => (q.clearUnder = k))}
          />
          <p className="tip small">{strings.clearUnder[`${o.clearUnder ?? 'keep'}Tip`]}</p>
        </>
      )}
      {filled && (
        <>
          <h4>{strings.text.letterColor}</h4>
          <Palette name="main" value={o.color} onPick={(c, p) => applyColor('main', c, p)} />
          {ownColors && (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  id="pFontColors"
                  checked={o.fontColors !== false}
                  onChange={(e) => edit(null, (q) => (q.fontColors = e.target.checked))}
                />{' '}
                {strings.text.fontColors}
              </label>
              {o.fontColors !== false && (
                <p className="tip small">{strings.text.fontColorsTip(ownColors.length)}</p>
              )}
            </>
          )}
        </>
      )}
      {o.outline && (
        <>
          <h4>{strings.text.outlineColor}</h4>
          <Palette
            name="outline"
            mini={filled}
            value={o.outlineColor}
            onPick={(c, p) => applyColor('outline', c, p)}
          />
          <Slider
            id="pOutW"
            label={strings.text.outlineThickness}
            min={0.8}
            max={5}
            step={0.1}
            value={o.outlineW}
            out={strings.panel.mm(o.outlineW.toFixed(1))}
            onInput={(v) => edit('outW' + id, (q) => (q.outlineW = v))}
          />
        </>
      )}
      <h4>{strings.text.wordShape}</h4>
      <div className="seg">
        <button className={'opt' + (!arch ? ' on' : '')} onClick={() => setArch(0)}>
          {strings.text.straight}
        </button>
        <button className={'opt' + (arch > 0 ? ' on' : '')} onClick={() => setArch(40)}>
          {strings.text.archUp}
        </button>
        <button className={'opt' + (arch < 0 ? ' on' : '')} onClick={() => setArch(-40)}>
          {strings.text.archDown}
        </button>
      </div>
      <div className="seg" style={{ marginTop: 6 }}>
        <button
          className={'opt' + (Math.abs(arch) >= 150 ? ' on' : '')}
          style={{ gridColumn: 'span 3' }}
          onClick={() => setArch(185)}
        >
          {strings.text.circle}
        </button>
      </div>
      {o.radius ? (
        <Slider
          id="pRadius"
          label={strings.text.circleSize}
          min={5}
          max={Math.round(Math.max(hp.w, hp.h) * 0.6)}
          step={0.5}
          value={o.radius}
          out={strings.text.across(inch(o.radius * 2))}
          onInput={(v) => edit('radius' + id, (q) => (q.radius = v))}
        />
      ) : arch ? (
        <Slider
          id="pArch"
          label={strings.text.curve}
          min={10}
          max={190}
          step={1}
          value={Math.abs(arch)}
          out={Math.abs(arch) >= 150 ? strings.text.circleWord : Math.abs(arch) + '%'}
          onInput={(v) => edit('arch' + id, (q) => (q.arch = (q.arch < 0 ? -1 : 1) * v))}
        />
      ) : null}
      <Slider
        id="pSpace"
        label={strings.text.space}
        min={-10}
        max={60}
        step={1}
        value={o.spacing || 0}
        out={(o.spacing || 0) + ''}
        onInput={(v) =>
          edit('space' + id, (q, hoop) => {
            q.spacing = v;
            fitText(q, hoop, m);
          })
        }
      />
      <Slider
        id="pSize"
        label={strings.text.size}
        min={5}
        max={Math.round(hp.h * 0.9)}
        step={1}
        value={o.size}
        out={strings.text.tall(inch(o.size * 0.7))}
        onInput={(v) =>
          edit('size' + id, (q) => {
            q.size = v;
            q._fit = 0;
          })
        }
      />
      <p className="warnline" id="pSizeWarn" hidden={!small}>
        {strings.text.sizeWarn}
      </p>
      <label className="check">
        <input
          type="checkbox"
          id="pShadow"
          checked={!!o.shadow}
          onChange={(e) =>
            edit(null, (q) => {
              q.shadow = e.target.checked;
              if (!q.shadowColor) q.shadowColor = [20, 20, 20];
            })
          }
        />{' '}
        {strings.text.shadow}
      </label>
      {o.shadow && (
        <Palette
          name="shadow"
          mini
          value={o.shadowColor || [20, 20, 20]}
          onPick={(c, p) => applyColor('shadow', c, p)}
        />
      )}
      <StitchPick o={o} />
      <RotSlider o={o} />
      <Acts o={o} />
    </>
  );
}
