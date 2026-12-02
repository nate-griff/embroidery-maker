#!/usr/bin/env python3
"""The glyph-dump oracle: load one font variant with Ink/Stitch v3.3.0's own FontVariant and
write every glyph as the lettering code sees it (L§6.3), for checking the TS font builder.

Usage: python3 -I dump_glyphs.py --yes <font_dir> <variant> <out.json>
  font_dir  an Ink/Stitch font folder (font.json(.xz) and <variant>.svg(.xz) or a variant folder)
  variant   ltr, rtl, ttb or btt

Output (JSON, numbers as Python repr so they round-trip exactly):
  {font, variant, glyphs: [...]} with glyphs in FontVariant.glyphs order (a dict: a repeated
  layer name keeps its first position and its last glyph). Per glyph:
  name        the dict key (layer label after "GlyphLayer-", NFC)
  glyph_name  Glyph.name (upstream cuts names longer than 11 characters, GL:40-42)
  width, min_x, baseline  as Glyph holds them (px)
  bbox        [left, top, right, bottom] over every path except command connectors, after the
              move to the origin (px)
  commands    Glyph.commands flattened: [{target, connector, symbol_id, symbol, x, y}], where
              symbol is the use's href without "#inkstitch_" and x, y its position (px)
  elements    for each element of nodes_to_elements(iterate_nodes(glyph)) after the glyph is
              copied into tools/inkstitch/template.svg and Font._set_style is applied:
              {type, node_id, method, superpath, attributes, style, stroke_width, color, commands}
              The glyph sits in a group with get_correction_transform(group, child=True), as the
              lettering extension places text (lettering.py:61), so the template's viewBox scale
              is cancelled: stroke_width and the satin threshold test (EL:247-249) are those of
              text at 100%. Without it a 1px single-subpath satin measures 3.779528 px and
              classifies as a SatinColumn, which lettering at 100% makes a Stroke.
              superpath   EmbroideryElement.path, the node's own path in glyph px (template
                          transforms are not applied)
              attributes  every inkstitch:* attribute (after the load-time migration)
              commands    [{command, target_point, point}]: target_point as Command computes
                          it inside the template (through the correction group, so within
                          about 1e-6 of glyph px); point is the use's x, y in glyph px

Local use only; never run in CI or `npm test`. Refuses to write without --yes.
"""
import json
import os
import sys
from copy import deepcopy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I leaves the script's directory off
import wxstub  # noqa: E402,F401  (wx stub, then inkstitch_env for sys.path)

import inkex  # noqa: E402

from lib.commands import ensure_command_symbols  # noqa: E402
from lib.elements import nodes_to_elements  # noqa: E402
from lib.elements.utils.nodes import iterate_nodes  # noqa: E402
from lib.lettering.font import Font  # noqa: E402
from lib.lettering.font_variant import FontVariant  # noqa: E402
from lib.svg import get_correction_transform  # noqa: E402
from lib.svg.tags import CONNECTION_END, SVG_PATH_TAG, SVG_USE_TAG, XLINK_HREF  # noqa: E402

TEMPLATE = os.path.join(HERE, '..', 'template.svg')
INKSTITCH_PREFIX = '{%s}' % inkex.NSS['inkstitch']


def superpath(csp):
    return [[[list(point) for point in node] for node in sub] for sub in csp]


def glyph_bbox(node):
    boxes = [inkex.Path(n.get('d')).bounding_box() for n in node.iterdescendants(SVG_PATH_TAG)
             if not n.get(CONNECTION_END, None)]
    boxes = [b for b in boxes if b is not None]
    if not boxes:
        return None
    return [min(b.left for b in boxes), min(b.top for b in boxes),
            max(b.right for b in boxes), max(b.bottom for b in boxes)]


def glyph_commands(glyph):
    out = []
    for target, pairs in glyph.commands.items():
        for connector, symbol_id in pairs:
            use = glyph.node.find(".//*[@id='%s']" % symbol_id)
            out.append({
                'target': target,
                'connector': connector,
                'symbol_id': symbol_id,
                'symbol': use.get(XLINK_HREF, ' ')[len('#inkstitch_'):],
                'x': float(use.get('x', 0)),
                'y': float(use.get('y', 0)),
            })
    return out


def method_of(element):
    for attr in ('satin_method', 'stroke_method', 'fill_method'):
        try:
            return getattr(element, attr)
        except AttributeError:
            continue
    return None


def color_of(element):
    try:
        return str(element.color)
    except Exception:  # EmptyDObject and friends have no colour
        return None


def element_dump(element):
    node = element.node
    try:
        stroke_width = element.stroke_width
    except Exception:
        stroke_width = None
    return {
        'type': type(element).__name__,
        'node_id': node.get('id'),
        'method': method_of(element),
        'superpath': superpath(element.path),
        'attributes': {'inkstitch:' + k[len(INKSTITCH_PREFIX):]: v
                       for k, v in node.attrib.items() if k.startswith(INKSTITCH_PREFIX)},
        'style': node.get('style'),
        'stroke_width': stroke_width,
        'color': color_of(element),
        'commands': [{
            'command': command.command,
            'target_point': list(command.target_point),
            'point': [float(command.use.get('x', 0)), float(command.use.get('y', 0))],
        } for command in element.commands],
    }


def dump(font_dir, variant):
    font = Font(font_dir, show_font_path_warning=False)  # metadata for _set_style (auto_satin)
    font_variant = FontVariant(font_dir, variant)
    document = inkex.load_svg(TEMPLATE).getroot()
    layer = document.findone(".//*[@id='design']")
    holder = inkex.Group()
    layer.append(holder)
    holder.set('transform', get_correction_transform(holder, child=True))
    glyphs = []
    for name, glyph in font_variant.glyphs.items():
        node = deepcopy(glyph.node)
        holder.append(node)  # commands need a document root (FragmentError otherwise)
        font._set_style(node)
        ensure_command_symbols(node)
        elements = nodes_to_elements(iterate_nodes(node))
        glyphs.append({
            'name': name,
            'glyph_name': glyph.name,
            'width': glyph.width,
            'min_x': glyph.min_x,
            'baseline': glyph.baseline,
            'bbox': glyph_bbox(glyph.node),
            'commands': glyph_commands(glyph),
            'elements': [element_dump(element) for element in elements],
        })
        holder.remove(node)
    return {'font': os.path.basename(os.path.normpath(font_dir)), 'variant': variant, 'glyphs': glyphs}


def main(argv):
    if '--yes' not in argv:
        sys.exit('This writes a glyph dump. Re-run with --yes to confirm.')
    args = [a for a in argv if a != '--yes']
    if len(args) != 3:
        sys.exit(__doc__)
    font_dir, variant, out_path = args
    if variant not in FontVariant.VARIANT_TYPES:
        sys.exit('variant must be one of %s' % ', '.join(FontVariant.VARIANT_TYPES))
    result = dump(font_dir, variant)
    with open(out_path, 'w', encoding='utf-8') as out:
        json.dump(result, out, ensure_ascii=False)
    print('%s %s: %d glyphs -> %s' % (result['font'], variant, len(result['glyphs']), out_path))


if __name__ == '__main__':
    main(sys.argv[1:])
