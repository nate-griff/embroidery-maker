#!/usr/bin/env python3
"""The lettering render oracle (L§6.2 steps 1-2): render one text corpus case with Ink/Stitch
v3.3.0's own Font.render_text into an SVG that tools/inkstitch/run.sh can stitch.

Usage: python3 -I render.py --yes <case.json> <out.svg> [--plan <out.json>]

case.json (packages/engine/test/corpus/text-<case>/case.json):
  {font, text, options?, topLayerOnly?}; options are the engine's RenderOptions (render.ts):
  backAndForth, align, letterSpacingMM, wordSpacingMM, lineHeightMM, scale, trimOption and
  path {points: [{x, y}] mm, position, vertical}. originMM must be absent or (0, 0).

The document is template-px.svg: px user units (viewBox = width), so the correction transform
is the identity and nothing passes through the "%f"-rounded scale of a mm document. The text
group carries the inkstitch:lettering settings and get_correction_transform (BL:212-214); the
destination group inside it gets scale(s), unclamped (the engine renders any scale and warns).
A path case adds the path (mm x 96 / 25.4) and runs TextAlongPath (lettering_along_path.py),
which renders the text again from the settings, with get_font_by_id patched to the case's
font and the engine's vertical names mapped to upstream's ('above' -> 'left', its default
branch; 'below' -> 'bottom'); the path is removed afterwards so it is not stitched. With
topLayerOnly, every embroiderable node but the first satin column is removed and that satin
gets every underlay off and ties="3" (no lock stitches), as the satin corpus's -top variants.

--plan also runs L§6.2 steps 3-5 in process (the stitch-group cache disabled, base.py:81-93,
stitch_groups_to_stitch_plan with collapse_len 3 and min_stitch_len 0.1) and writes
{records: [[x_mm, y_mm, cmd]], threads}, uncentred, to cross-check the CLI.

Fonts come from /opt/inkstitch/fonts/src/<font> (INKSTITCH_FONTS overrides). Local use only;
never run in CI or `npm test`. Refuses to write without --yes.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I leaves the script's directory off
import wxstub  # noqa: E402,F401  (wx stub, then inkstitch_env for sys.path)

import types  # noqa: E402

import inkex  # noqa: E402

import lib  # noqa: E402

# lib/extensions/__init__.py imports every extension, GUI ones and fontTools included; register
# the package without running it so only lettering_along_path and its own imports load.
_extensions = types.ModuleType('lib.extensions')
_extensions.__path__ = [os.path.join(os.path.dirname(lib.__file__), 'extensions')]
sys.modules['lib.extensions'] = _extensions
import lib.extensions.lettering_along_path as tap  # noqa: E402
from lib.lettering.font import Font  # noqa: E402
from lib.svg import PIXELS_PER_MM, get_correction_transform  # noqa: E402
from lib.svg.tags import EMBROIDERABLE_TAGS, INKSTITCH_LETTERING  # noqa: E402

TEMPLATE = os.path.join(HERE, 'template-px.svg')
FONTS = os.environ.get('INKSTITCH_FONTS', '/opt/inkstitch/fonts/src')
ALIGN = {'left': 0, 'center': 1, 'right': 2, 'block': 3, 'block-letters': 4}
VERTICAL = {'above': 'left', 'below': 'bottom', 'baseline': 'baseline'}
UNDERLAYS = ('contour_underlay', 'center_walk_underlay', 'zigzag_underlay')


def render(case):
    opts = case.get('options', {})
    origin = opts.get('originMM', {'x': 0, 'y': 0})
    if origin['x'] != 0 or origin['y'] != 0:
        sys.exit('originMM must be (0, 0): the corpus compares in document px')
    font = Font(os.path.join(FONTS, case['font']), show_font_path_warning=False)
    scale = opts.get('scale', 1)
    settings = {
        'text': case['text'],
        'back_and_forth': opts.get('backAndForth', False),
        'font': font.marked_custom_font_id,
        # Deliberately a float: the engine takes any positive scale, and int() would round it off.
        # Upstream's batch lettering writes int(scale * 100) (batch_lettering.py:201); here the
        # value is only read back as settings.scale / 100 by TextAlongPath (TAP:85), so a float
        # keeps the case's exact scale (the destination group's scale() below uses `scale`).
        'scale': scale * 100,
        'trim_option': opts.get('trimOption', 0),
        'use_trim_symbols': False,
        'color_sort': 0,
        'text_align': ALIGN[opts.get('align', 'left')],
        'letter_spacing': opts.get('letterSpacingMM', 0),
        'word_spacing': opts.get('wordSpacingMM', 0),
        'line_height': opts.get('lineHeightMM', 0),
    }

    svg = inkex.load_svg(TEMPLATE).getroot()
    layer = svg.findone(".//*[@id='design']")
    group = inkex.Group()
    group.label = case['text']
    group.set(INKSTITCH_LETTERING, json.dumps(settings))
    layer.append(group)
    group.set('transform', get_correction_transform(group, child=True))
    destination = inkex.Group()
    group.append(destination)
    font.render_text(case['text'], destination, None, settings['back_and_forth'], settings['trim_option'],
                     False, 0, settings['text_align'], settings['letter_spacing'], settings['word_spacing'],
                     settings['line_height'])
    destination.transform = inkex.Transform(f'scale({scale})')

    path = opts.get('path')
    if path is not None:
        d = 'M ' + ' L '.join('%r,%r' % (p['x'] * PIXELS_PER_MM, p['y'] * PIXELS_PER_MM) for p in path['points'])
        guide = inkex.PathElement(d=d, style='fill:none;stroke:#000000;stroke-width:1px')
        layer.append(guide)
        tap.get_font_by_id = lambda font_id, show_font_path_warning=True: font
        tap.TextAlongPath(svg, group, guide, path.get('position', 'left'), VERTICAL[path.get('vertical', 'above')])
        guide.delete()

    if case.get('topLayerOnly'):
        satin = None
        for node in list(group.iterdescendants(EMBROIDERABLE_TAGS)):
            if satin is None and node.get('inkstitch:satin_column') in ('True', 'true'):
                satin = node
            else:
                node.delete()
        if satin is None:
            sys.exit('topLayerOnly: the text has no satin column')
        for attr in UNDERLAYS:
            satin.set('inkstitch:' + attr, 'False')
        satin.set('inkstitch:ties', '3')
        satin.attrib.pop(inkex.addNS('force_lock_stitches', 'inkstitch'), None)
    return svg


def plan(svg_path):
    # L§6.2 steps 3-5 on the written document, as the output extension would stitch it.
    import lib.elements.element as element_module
    from lib.elements import nodes_to_elements
    from lib.elements.utils.nodes import iterate_nodes
    from lib.stitch_plan import stitch_groups_to_stitch_plan

    element_module.is_cache_disabled = lambda: True
    root = inkex.load_svg(svg_path).getroot()
    elements = nodes_to_elements(iterate_nodes(root))
    groups = []
    for el, nxt in zip(elements, elements[1:] + [None]):
        groups.extend(el.embroider(groups[-1] if groups else None, nxt))
    stitch_plan = stitch_groups_to_stitch_plan(groups, collapse_len=3, min_stitch_len=0.1)
    records, threads = [], []
    for block in stitch_plan:
        threads.append(block.color.to_hex_str().lower())
        for s in block.stitches:
            cmd = ('color' if s.color_change else 'jump' if s.jump else 'trim' if s.trim else
                   'stop' if s.stop else 'stitch')
            records.append([s.x / PIXELS_PER_MM, s.y / PIXELS_PER_MM, cmd])
    return {'records': records, 'threads': threads}


def main(argv):
    if '--yes' not in argv:
        sys.exit('This writes a lettering render. Re-run with --yes to confirm.')
    args = [a for a in argv if a != '--yes']
    plan_out = None
    if '--plan' in args:
        i = args.index('--plan')
        plan_out = args[i + 1]
        del args[i:i + 2]
    if len(args) != 2:
        sys.exit(__doc__)
    case_path, out_path = args
    with open(case_path, encoding='utf-8') as f:
        case = json.load(f)
    svg = render(case)
    with open(out_path, 'wb') as out:
        out.write(svg.tostring())
    if plan_out is not None:
        with open(plan_out, 'w', encoding='utf-8') as out:
            json.dump(plan(out_path), out)


if __name__ == '__main__':
    main(sys.argv[1:])
