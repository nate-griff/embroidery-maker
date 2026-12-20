// How the app names an object (the layers panel, and warnings that mention one). Plain module: no React.
import { BASIC_OLD, SH } from '../canvas/shapes';
import { isShape, isText, type DesignObject } from './model';
import { strings } from '../strings';

export function shapeLabel(kind: string): string {
  const lib = SH[kind];
  if (lib) return lib.name;
  if (kind === 'custom') return strings.shape.custom;
  if (kind === 'band') return strings.shape.band;
  return BASIC_OLD.find((b) => b[0] === kind)?.[1] ?? strings.shape.fallback;
}

export function layerName(q: DesignObject): string {
  if (isText(q)) return `\u201C${(q.text || '').slice(0, 20).replace(/\n/g, ' ')}\u201D`;
  if (isShape(q)) return shapeLabel(q.kind);
  // an opened embroidery file goes by its file name, as its panel heading does
  if (q.type === 'stitches' && q.name) return q.name;
  const names = strings.layers as Record<string, unknown>;
  const label = names[q.type];
  if (typeof label === 'string') return label;
  return typeof q.name === 'string' ? q.name : q.type;
}
