# Ink/Stitch v3.3.0 satin column: port-oriented brief

Sources (all line refs are `.reference/inkstitch/lib/...`): `elements/satin_column.py` = **SC** (2075 lines),
`elements/element.py` = **EL**, `utils/geometry.py` = **GEO**, `stitches/running_stitch.py` = **RS**,
`stitch_plan/stitch_group.py` = **SG**, `stitch_plan/color_block.py` = **CB**, `elements/utils/stroke_to_satin.py` = **S2S**.

## 0. Unit conventions (read first)

Upstream works in **px** (user units, `PIXELS_PER_MM = 96/25.4 = 3.7795`, `svg/units.py:12`). Any param whose attribute
name ends in `_mm` is multiplied by PPM at read time (EL:111-123, 160-161, 179-187). Percent params stay raw.
**Every hard-coded length in SC is px.** Port in mm by writing `const PX = 25.4/96` and `x * PX`:

| SC line | const (px) | meaning |
|---|---|---|
| 270-272 | `max(zigzag_spacing, 0.01)` | floor on spacing (after mm->px) |
| 395, 407 | `max(.., 0.01)` | running stitch length / tolerance floors |
| 462-475 | `max(tol, 0.01*PPM)` | contour/center-walk tolerance floors |
| 677-690 | `start+end >= length-0.5` -> push comp no-op; `end==0 -> 1e-8` | push comp guard |
| 711-712 | `set_precision(.., 1e-5)` | snap rail coords to 1e-5 grid |
| 828 | `length > 0.1` | min length of a "possible rail" |
| 1215-1222 | `previous_stitch.length() < 0.01`; `distance > 0.01` | _stitch_distance / revise guard |
| 1244 | `max(len0,len1,0.01)` | num_points floor |
| 1340 | `> 0.1 * PIXELS_PER_MM` | last-stitch suppression (this one is 0.1 **mm**) |
| 1967 | end_point dropped if centerline end within `5` px (1.32 mm) | |
| 1604 | `distance < 0.1` | split_linestring fallback |
| EL:602-609 | `cspsubdiv(path, 0.1)` | bezier flatness tolerance 0.1 px (0.0265 mm) |
| GEO:225-253 | `distance < 0.0001` | offset_points degenerate |
| 780, 1151 | rung scale 1.1; `rung.length < 5` -> scale x3 | synthesized/split rungs |
| 773 | `interpolate(0.2)` absolute 0.2 px (NOT normalized) | rung for 2-point rails |
| S2S:94 | `dist(path[0],path[-1]) < 1` | self-intersection test |

Engine tolerance default is 0.05 mm vs upstream 0.1 px (0.0265 mm); pass 0.0265 for parity in fixtures.
Global metadata defaults (utils/settings.py:10-12): `min_stitch_len_mm = 0.1`, `collapse_len_mm = 3` (min jump),
`min_satin_stroke_width_mm = 1`. Min-stitch-len is used inside SC (line 845-856, 1838) and by the plan's duplicate filter (CB:117-143, already ported in `assemble.ts`).

## 1. Inputs: rails, rungs, validation

**Element routing** (`elements/utils/nodes.py:53`): stroke colour present AND `inkstitch:satin_column` true AND
(`len(path) > 1` subpaths OR stroke-width > 1 mm) -> SatinColumn. Otherwise Stroke.

**Subpaths** (SC:647-657 `filtered_subpaths`): flatten the transformed path (EL:534-540, 602-609) to point lists, drop
subpaths with <= 1 point. If exactly **1** subpath remains -> "stroke satin": `convert_path_to_satin(path, stroke_width, join_style_args, rungs_at_nodes=True)`
(S2S:25-82, 84-120). That uses GEOS `LineString.offset_curve(+-width/2, join style)` for both rails and auto-generated rungs
(S2S:181-282); self-intersection -> split path in halves recursively (depth 20); closed loop -> rotate start (`set_first_node`, `fix_loop`).
Result `paths = rails + rungs`. **Recommend deferring stroke-satin** (needs one-sided offset_curve, not in `Geom`). Fonts never use it.

**Rail detection** (`rail_indices`, SC:790-842; `rails` SC:660-667):
- `n <= 2`: indices `[0..n-1]` (old-style: no rungs).
- else compute for each path i the number of other paths it `intersects` (shapely `intersects`: any shared point, includes touching).
- `n == 3`: rails are those with count == 1 and length > 0.1 px (two rails each hit by the single rung).
- `n >= 4`: rails are those with count > 2 and length > 0.1 px (so >= 3 rungs).
- If exactly 2 candidates -> rails. Else fallback: the 2 **longest** paths (hash `#` ambiguity; exactly-two-rungs case warns).
- Rails are then taken in **original path order** (not length order). `swap_satin_rails` swaps them (only when exactly 2).
- Rungs = all other subpaths, original order (SC:735-748).

**Rail direction** (`line_string_rails` SC:710-726, `_get_rails_to_reverse` SC:338-380): `reverse_rails` in {automatic, none, first, second, both}.
Automatic (2 rails only): for i in 0..9, `d=i/10`; `s_same += |R0(d) - R1(d)|`, `s_rev += |R0(d) - R1(1-d)|` using normalized interpolate;
if `s_same > s_rev` reverse the **second** rail. Fonts use `none`. Rails snapped to 1e-5 grid via `set_precision`. Empty rail -> no rails -> NotStitchable.

**No-rung (old-style) satin** (`_synthesize_rungs`, SC:749-788): when exactly 2 subpaths. Take the *original bezier end-points*
(`Path(parse_path()).break_apart()` -> `end_points`, NOT flattened points; so the engine needs to keep un-flattened node lists).
Apply reverse flags. If a rail has > 2 nodes **or** rails differ in node count: drop first/last node (`points[1:-1]`). Else (2 and 2 nodes):
single rung from `rail.interpolate(0.2)` (px, absolute) on each rail. Rung k = `zip` of the k-th node of each rail (truncates to shorter);
each rung scaled 1.1 about its bbox centre (shapely `scale` default origin='center' = bbox centre) so it surely crosses.
Returns [] if not exactly 2 rails of >1 node.

**flattened_sections** (SC:859-896) - the heart of rung handling:
```
rails = line_string_rails.map(r => applyPushComp(r, push_start, push_end))      # push_compensation_px = [start,end] applied to BOTH rails
cut[0]=[], cut[1]=[]
for rung in line_string_rungs:
    inter = rung ∩ MultiLineString(rails)
    if inter is MultiPoint and inter.count > 2: continue          # ignore rung that crosses rails more than twice
    for i, rail in rails: (pr, pt) = nearest_points(rung, rail);  cut[i].push(rail.project(pt))
for i: rails[i] = cut_multiple(rails[i], cut[i])                   # N+1 pieces, may contain null (see below)
sections = zip(rails[0], rails[1]) filtered to pairs where both non-null
```
Rung only needs to come *near* a rail (nearest point, not necessarily intersection). `cut_multiple` (GEO:47-78) / `cut` (GEO:17-44):
`cut(line,d)`: `d<=0 -> [null, line]`; `d>=length -> [line, null]`; else split at d (reuses vertex if `traveled == d` exactly).
`cut_multiple` sorts distances; for each: pops last piece, cuts at `d - distance_so_far`, pushes `before`; if `after` null it is parked in `nones` (appended at the
END of the list); else `distance_so_far += before.length` (if before non-null) and pushes `after`. Quirk to preserve: a cut at distance<=0 inserts a **null in the middle**
(`before=null`), so indexes can shift vs the other rail; the pair filter then drops mismatched index pairs. Port the function literally.

**push compensation** (`_apply_push_comp` SC:677-690, `_extend_line` SC:692-708): `start<0` -> extend first segment backwards by |start| (scale segment about its 2nd point
by `(len-value)/len`, prepend new first point) and set start=0; `end<0` same on reversed line. If both 0 return as-is. `end==0 -> 1e-8`.
If `start+end >= length - 0.5(px)` return unchanged. Else `substring(line, start, -end)` (shapely `substring` with negative end = from the end). Pure polyline ops.

**Validation** (SC:897-933): errors -> `NotStitchable` (no rails; or `to_stitch_groups()` empty). Warnings (do not block): ClosedPath (path has `Z`);
single path -> StrokeSatin (+Narrow if width < 1 mm); 4 subpaths -> TwoRungs; 2 subpaths -> NoRung (+UnequalPoints if rails' flattened point counts differ);
>2 subpaths -> per rung/rail: DanglingRung (empty intersection) or TooManyIntersections (intersection not a single Point).
Port as `diagnostics: {code, point}[]` returned beside the groups.

## 2. Params (SC line = declaration; attr = `inkstitch:<attr>`; booleans parse `yes|y|true|t|1` case-insens. - fonts write `True`/`False`)

Split params ("a b") = whitespace-split, one number applies to both, else 2 numbers, invalid -> default (EL:141-158). Index 0 = first rail side/start, 1 = second rail side/end.

| prop (SC) | attribute | default | unit | notes / min |
|---|---|---|---|---|
| satin_method (136) | `satin_method` | `satin_column` | enum | `satin_column`,`e_stitch`,`s_stitch`,`zigzag` |
| zigzag_spacing (270) | `zigzag_spacing_mm` | 0.4 | mm | peak-to-peak; **min 0.01 px** |
| pull_compensation_px (301) | `pull_compensation_mm` | "0 0" | mm each side | split param; expands pair outward from centre |
| pull_compensation_percent (285) | `pull_compensation_percent` | "0 0" | % of pair distance, each side | divided by 100 at use |
| push_compensation_px (321) | `push_compensation_mm` | "0 0" | mm | [start,end]; shrinks column ends (negative extends); used in flattened_sections |
| short_stitch_inset (243) | `short_stitch_inset` | "15" | % | space-separated sequence; each `min(v/100, 0.5)` |
| short_stitch_distance (255) | `short_stitch_distance_mm` | 0.25 | mm | 0/empty list disables shortening |
| split_method (180) | `split_method` | `default` | enum | `default`,`simple`,`staggered` |
| max_stitch_length_px (190) | `max_stitch_length_mm` | none | mm | `or None` (0 disables splitting) |
| split_staggers (231) | `split_staggers` | 4 | float | fractional allowed |
| random_split_jitter (199) | `random_split_jitter_percent` | 0 | +-% | clamp 0..100; default method only |
| random_split_phase (208) | `random_split_phase` | false | bool | default method only; changes short-stitch logic |
| min_random_split_length_px (217) | `min_random_split_length_mm` | = max len | mm | `min(max_len, value)`; None if no max_len |
| random_width_decrease/increase (146,156) | `random_width_{decrease,increase}_percent` | 0 | % each side | split param /100 |
| random_zigzag_spacing (164) | `random_zigzag_spacing_percent` | 0 | +-% | `max(.,0)/100` |
| random_seed (612) | `random_seed` | node id | string | |
| reverse_rails (335) | `reverse_rails` | `automatic` | enum | automatic/none/first/second/both |
| swap_rails (384) | `swap_satin_rails` | false | bool | |
| running_stitch_length (395) | `running_stitch_length_mm` | 2.5 | mm | min 0.01 px. Travel/connect stitches AND centerline |
| running_stitch_tolerance (407) | `running_stitch_tolerance_mm` | 0.1 declared; **code fallback 0.2** | mm | min 0.01 px. Fonts nearly always set it. Used for center-walk sampling + `even_running_stitch` tolerance |
| running_stitch_position (416) | `running_stitch_position` | 50 | % | 0..100 clamp; travel line between rails |
| start_at_nearest_point (424) | `start_at_nearest_point` | true | bool | |
| end_at_nearest_point (432) | `end_at_nearest_point` | true | bool | |
| contour_underlay (437) | `contour_underlay` | false | bool | |
| contour_underlay_stitch_length (444) | `contour_underlay_stitch_length_mm` | 3 | mm | min 0.01 px |
| contour_underlay_stitch_tolerance (461) | `contour_underlay_stitch_tolerance_mm` | 0.2 | mm | also the **plot spacing**; min 0.01*PPM px |
| contour_underlay_inset_px (475) | `contour_underlay_inset_mm` | "0.4 0.4" | mm each side | split |
| contour_underlay_inset_percent (488) | `contour_underlay_inset_percent` | "0 0" | % each side | split |
| center_walk_underlay (494) | `center_walk_underlay` | false | bool | |
| center_walk_underlay_stitch_length (501) | `center_walk_underlay_stitch_length_mm` | 3 | mm | |
| center_walk_underlay_stitch_tolerance (519) | `center_walk_underlay_stitch_tolerance_mm` | 0.2 | mm | **declared but never read** (center walk uses running_stitch_tolerance) |
| center_walk_underlay_repeats (531) | `center_walk_underlay_repeats` | 2 | int | min 1. Odd => whole column direction reversed |
| center_walk_underlay_position (541) | `center_walk_underlay_position` | 50 | % | clamp 0..100 |
| zigzag_underlay (546) | `zigzag_underlay` | false | bool | |
| zigzag_underlay_spacing (557) | `zigzag_underlay_spacing_mm` | 3 | mm | min 0.01 px; plotted at spacing/2 |
| zigzag_underlay_inset_px (568) | `zigzag_underlay_inset_mm` | **half of contour inset** (default evaluated even if contour off) | mm each side | split |
| zigzag_underlay_inset_percent (589) | `zigzag_underlay_inset_percent` | half of contour percent | % | split |
| zigzag_underlay_max_stitch_length (601) | `zigzag_underlay_max_stitch_length_mm` | none | mm | splits long underlay stitches |
| min_stitch_length / min_jump_stitch_length (EL:314,322) | `min_stitch_length_mm`, `min_jump_stitch_length_mm` | none -> metadata 0.1 / 3 mm | mm | per-element overrides; SC:845-856 |
| ties / force_lock_stitches / lock_start / lock_end (EL:331-356, 612-630) | `ties`, `force_lock_stitches`, `lock_start`, `lock_end` | 0 (both) / false / half_stitch / half_stitch | | ties: 0 both,1 before,2 after,3 neither |
| trim_after / stop_after (EL:461,471) | | false | | set on LAST group of element in `embroider` (EL:763-765) |

Common to all stitch types in this file: `satin_column` attr is the route flag (SC:121). Commands (`starting_point`, `ending_point`) are SVG
command symbols; skip in port (use explicit start/end API instead).

## 3. Core algorithm

### 3.1 offset_points (GEO:225-253)
```
offsetPoints(p1, p2, offPx[2], offProp[2]):
  d = |p1-p2|; if d < 0.0001: return [p1,p2]
  oa = offPx[0] + d*offProp[0];  ob = offPx[1] + d*offProp[1]
  tot = oa+ob; if tot < -d: s = -d/tot; oa*=s; ob*=s          # never contract past the midpoint
  return [p1 + unit(p1-p2)*oa, p2 + unit(p2-p1)*ob]            # +ve = expand away from other point
```
Pull comp: `(pull_px[], pull_pct/100)`. Underlay inset: negated. Centerline at fraction p: `offProp = [-p/100, -(100-p)/100]` (both points collapse onto the point p of the way from rail0 to rail1).

### 3.2 SatinProcessor (SC:2044-2075)
`process_points(pos0,pos1)`: if `use_random`: `roll = prngFloats(seed, cycle++)`; `prop = (offProp - random_width_decrease) + roll[0:2] * (increase+decrease)`;
else `prop = offProp`. Returns `offsetPoints(pos0,pos1,offPx,prop)`. `get_stitch_spacing_multiple()`: random? `max(1 + (roll[0]-0.5)*2*random_zigzag_spacing, 0.01)` (consumes a cycle) : 1.
`seed = join_args(random_seed, "satin-points")`. **With all random_* = 0 the multiplier is 1.0 and prop=offProp**, so random can be left out; but note `use_random=True` still burns PRNG calls (irrelevant when unused).

### 3.3 _stitch_distance (SC:1215-1236)
```
prev = pPrev1 - pPrev0
if |prev| < 0.01: return distance(segment(pos0,pos1), point pPrev0)
n = unit(prev).rotateLeft()                       # (-y, x)
return max(|(pos0-pPrev0)·n|, |(pos1-pPrev1)·n|)   # perpendicular spacing; max handles curve inside/outside
```

### 3.4 plot_points_on_rails (SC:1237-1347)
```
plot(spacing, offPx=(0,0), offProp=(0,0), useRandom=false) -> [(a,b)]:
  proc = SatinProcessor(...); pairs=[]
  for i,(s0,s1) in flattened_sections:
    if i==0: old0=s0[0]; old1=s1[0]; pairs.push(proc.process(old0,old1))
    path0=LineString(s0); path1=LineString(s1)
    numPoints = max(len0, len1, 0.01)/spacing          # LONGER of the two
    secSpacing = 1/numPoints                           # normalized units
    mult = proc.spacingMultiple(); cur = spacing*mult
    dist = stitchDistance(s0[0], s1[0], old0, old1)
    toTravel = (1 - min(dist/spacing, 1)) * secSpacing * mult      # carry-over from previous section
    cursor=0; iter=0
    while cursor + toTravel <= 1:
      iter++
      pos0 = path0.interpolate(cursor+toTravel, normalized); pos1 = same on path1
      if iter <= 2:                                    # at most two "revise" passes per stitch
        dist = stitchDistance(pos0,pos1,old0,old1)
        if dist > 0.01 and |(cur-dist)/cur| > 0.05:
          toTravel = (cur/dist)*toTravel
          if iter==1: toTravel = min(toTravel, 1-cursor)
          continue                                     # retry (does not advance cursor)
      cursor += toTravel
      mult = proc.spacingMultiple(); toTravel = secSpacing*mult; cur = spacing*mult
      old0=pos0; old1=pos1; pairs.push(proc.process(pos0,pos1)); iter=0
  # after all sections (s0,s1 = LAST section vars):
  if pairs and s0 and s1 and stitchDistance(s0[-1], s1[-1], old0, old1) > 0.1mm:
      pairs.push(proc.process(s0[-1], s1[-1]))
  return pairs
```
Notes: `old0/old1` are the *un-offset* rail points. The `iter` counter is reset to 0 only after a stitch is accepted. `continue` on the 2nd revision falls out
of the `iter<=2` branch (third pass accepts whatever it computed). The "pair" order is (rail0 point, rail1 point) = (a, b). Empty sections -> `pairs` empty (callers guard).

### 3.5 inset_short_stitches_sawtooth (SC:1885-1920)
```
if !short_stitch_distance or short_stitch_inset empty: return pairs
maxLen = random_split_phase ? null : max_stitch_length
lastA=lastB=null; idxA=idxB=0
for (a,b): (offA,lastA,idxA) = off(a,b,lastA,idxA); (offB,lastB,idxB)=off(b,a,lastB,idxB)
           out.push(offsetPoints(a,b,[offA,offB],[0,0]))

off(pt, other, last, idx):
  if idx >= inset.length: idx = 0
  dist = |pt-other|; insetPx = inset[idx]*dist
  if split_method=="default" && maxLen && !random_split_phase: insetPx = min(insetPx, maxLen/3)
  if last==null || |pt-last| >= short_stitch_distance: last=pt; idx=0; off=0
  else: off = -insetPx; idx++                     # note `last` is NOT updated for an inset point
  return (off,last,idx)
```
Each rail independently tracks its own "last full-length point"; points closer than `short_stitch_distance` to the last un-inset point get inset
(sawtooth on the inside of curves). Result "short" pairs replace the end points of the stitches; the unshortened (a,b) are still used for split-point generation
in the default/even methods.

### 3.6 Split points (SC:1823-1883) - `get_split_points` dispatch returns (points, count)
- **default** (`_get_split_points_default`, SC:1831): `if !length -> ([],None)`; `minLen = min_random_split_length ?? length`;
  `if |a-b| <= minLen -> ([],1)`. If `random_phase`: `split_segment_random_phase(a_short,b_short,...)` then drop first/last point if within `min_stitch_len` of `a`/`b` (needs PRNG; defer).
  elif `count != null`: `split_segment_even_n(a,b,count,jitter,seed)` -> (pts, count). else `split_segment_even_dist(a,b,length,jitter,seed)` -> (pts, pts.length+1).
  - `even_n(a,b,n)`: `n<=1 -> []`; points at `k/n` for k=1..n-1 along a->b (RS:26-40; jitter via PRNG, 0 -> exact).
  - `even_dist(a,b,L)`: `n = ceil(|a-b|/L)` then `even_n` (RS:43-47).
  - `count` carries the previous row's segment count into the next diagonal so rows and diagonals get matching spacing (do_satin passes `last_count`).
- **simple** = staggered with `_staggers=1` (SC:1855).
- **staggered** (SC:1858-1883): `if !length || |a-b| <= length -> []`. If `from_end`: swap (a,b) and (a_short,b_short). `min_val = project(a_short onto line a-b)`, `max_val = project(b_short ...)`.
  `split_segment_stagger_phase(a,b,L,staggers,row_num,min_val,max_val)` (RS:66-89): `offset = ((row_num/staggers) mod 1) * L`; positions `offset + k*L` while `< dist`, keep those with `min_val < pos < max_val`.
  Reverse list if `from_end`. Row numbering: row `i` is `2*i+1`, the diagonal into row `i` is `2*i`. Returns `(points, None)`.

### 3.7 Top layer generators (all take `pairs = plot(zigzag_spacing, pull_px, pull_pct/100, use_random=true)`; then `short = insetShort(pairs)`)
**do_satin** (SC:1616-1669), `last*` start null:
```
for i,(a,b),(as,bs):
  if lastPoint: (sp,_) = split(lastPoint, a, lastShort, as, maxLen, lastCount, jitter, phase, minSplit, seed, row=2i, fromEnd=true); push sp tagged split
  push as (tag edge)
  (sp,lastCount) = split(a, b, as, bs, maxLen, null, ..., row=2i+1); push sp
  push bs (tag edge)
  lastPoint=b; lastShort=bs
if centerWalkIsOdd: reverse(stitches)
```
The diagonal (b_prev -> a_next) split uses the *un-shortened* b_prev and a (default method) or short-clipped min/max (staggered).
**do_zigzag** (SC:1769-1821): `pairs = plot(spacing/2, ...)`; `pts = pairs.map((p,i)=>p[i%2])` (alternate rail0, rail1); regroup in chunks of 2 `[pts[i],pts[i+1]]`; drop last chunk if length 1
(**crashes upstream if `pts` empty/1 -> `pairs[-1]` on empty list**; guard). `short = insetShort(chunks)`. Then identical emission to do_satin but tags `peak_a`/`peak_b` on edge stitches, and no `last_count` (passes None).
Diagonals go from previous chunk's b to this chunk's a. Odd centre-walk reverses.
**do_e_stitch** (SC:1671-1719): per row `[as, splits.., bs, ..splits reversed.., as]`; if `lastPoint` and `max_len` and `zigzag_spacing > max_len`: add `split(lastPoint, left, lastPoint, left, maxLen)` points (spine subdivision; note default method returns `[]` when distance <= len). Tags `e_stitch`. Odd reverses.
**do_s_stitch** (SC:1721-1767): per row `pts=[as, splits.., bs]`, reversed when `i%2==0`; spine subdivision is **computed but never added** (dead code, `initial_points` unused) - replicate by not adding; `add_stitches(pts)`. Odd reverses.
Edge/peak/split tags matter only for (a) zigzag-method contour underlay and (b) nothing else in-engine; engine `Stitch` has no tags so use a local `{pt, tag?}` type or parallel arrays inside the satin module.

### 3.8 Connect / running stitch helpers (SC:1925-1938)
```
addRunningStitches(from, to, group): if |to-from| > running_stitch_length: group.add(even_dist_split(from,to,len)); group.add(to)
connectAndAdd(group, next): if next empty: return group
   if group nonempty: addRunningStitches(group.last, next.first, group)
   return group + next            # concat -> note `to` appears twice (junction duplicate, removed later by min-stitch filter)
```
`StitchGroup.__add__` (SG:44-49) drops tags/trim flags but keeps colour + lock settings. **If the gap is <= running_stitch_length the layers are joined with a direct stitch (no jump).**

## 4. Underlays and assembly (to_stitch_groups, SC:1996-2041)

```
start = start_point(last_group); end = end_point(next_stitch(next_element))     # both usually null in a font (see §4.3)
top = topLayer()                                                                 # do_satin|e|s|zigzag
groups = []
if center_walk:     groups += do_center_walk(end)
if contour:         groups += do_contour_underlay(top, end)
if zigzag_underlay: groups += do_zigzag_underlay(end)
groups += end ? split_top_layer(top,end) : [top]
if end: groups = sort_stitch_groups(groups, end)
if start != null: groups = [connect_stitch_group_with_point(groups[0], start)] + groups
if end: groups.push(do_end_path(end))
result = fold connectAndAdd over groups with an initial empty StitchGroup(color, force_lock, lock_stitches)
return result nonempty ? [result] : []        # ONE StitchGroup per satin
```
Order: **center walk -> contour -> zigzag underlay -> top**. One StitchGroup out; lock stitches / trim / jump come from the existing plan assembler.
Tags (stitch-level): underlay `satin_column,satin_column_underlay` + `satin_center_walk|satin_contour_underlay|satin_zigzag_underlay`; top `satin_column` + edge/split. Not needed by the engine.
`_center_walk_is_odd()` = `center_walk_underlay && repeats % 2 == 1` (SC:935). (Note: odd repeats also flips top/contour/zigzag even if the centre walk itself is off? No: the property requires `center_walk_underlay` true.)

### 4.1 Center walk (SC:1491-1521) and centre line (SC:1199-1213)
```
centerLine(pos, stitchLen): pairs = plot(running_stitch_tolerance, (0,0), [-pos/100, -(100-pos)/100])   # spacing = TOLERANCE (very dense sampling)
  pts = pairs.map(p=>p[0]);  st = evenRunningStitch(pts, [stitchLen], running_stitch_tolerance); if st.length==1: st.push(st[0])
centerWalk(no end point): st = centerLine(center_walk_underlay_position, center_walk_underlay_stitch_length)
  n = st.length; for i in 0..repeats-2:  i even: st += reversed(st[:n]);  i odd: st += st[:n]      # repeats=2 -> down+back; 3 -> down,back,down
```
Uses **running_stitch_tolerance**, not center_walk_underlay_stitch_tolerance. With an end point the centre line is split in two groups (SC:1498-1508).

### 4.2 Contour underlay (SC:1408-1471)
```
pairs = plot(contour_underlay_stitch_tolerance, -contour_inset_px, -contour_inset_pct/100)     # spacing = tolerance
if empty: return []
s1 = evenRunningStitch(pairs.map(p=>p[0]), [contour_len], contour_tol);  s2 = same on p[1]
if satin_method=="zigzag": trim s1,s2 to start/end at the peak_a/peak_b stitches of `top` (SC:1436-1448, 1473-1489)  # can defer
s1 = pushCompOnPoints(s1, inset_px[0], inset_px[1]); s2 likewise                 # shortens BOTH sides by contour inset at start & end
odd ? s1.reverse() : s2.reverse()
no end point: group = s1; addRunningStitches(s1.last, s2.first, group); group += s2        # up one side, travel, back down the other
```
Default (even) result: first side start->end, second side end->start; ends back at the start where the top layer starts.
### 4.3 Zigzag underlay (SC:1523-1578)
```
pairs = plot(zigzag_underlay_spacing/2, -zz_inset_px, -zz_inset_pct/100); if odd: pairs.reverse()
fwd  = pairs.map((p,i)=>p[i%2]);   back = reverse(pairs.map((p,i)=>p[(i+1)%2]))        # enumerate(pairs,1)
each of fwd, back -> group via _generate_zigzag_stitch_group (SC:1565-1578): for consecutive points, if max_len and dist>max_len: insert even_dist splits;
   add point (tag edge)
no end point: two groups [fwd, back] later joined by connectAndAdd (running stitch if gap > running_stitch_length)
```
Together fwd+back make the "\/\/\/ then /\/\/\" lattice. Underlay default inset (when `zigzag_underlay_inset_*` absent) = **half the contour inset even if contour underlay is off** (0.2 mm / 0%).

### 4.4 Start / end point plumbing (SC:1349-1377, 1592-1614, 1941-2000) - **defer to a later task**
- `start_at_nearest_point`/`end_at_nearest_point` (default **true** when attribute absent; medium_font sets both false; tt_masters/initials leave true).
  `start_point(last_group)`: nearest point of `offset_center_line` (centre line at `running_stitch_position`, SC:1194) to last stitch; if that start would create a jump
  (`> min_jump`) while the compensated_shape (SC:629-645, both pull-compensated rails) is within `min_jump`, start at the outline instead.
  `end_point(next_stitch)`: nearest point of `compensated_shape` to the next element's approximate first stitch; ignored if within 5 px of centre-line end.
- With an end point, top layer and every underlay are **split at the end point** (`find_cut_points` -> `_split_linestring_at_end_point`), re-ordered
  (`_sort_stitch_groups` SC:1987-1994) so the column is stitched start..end-point then back from the far end, with a centre-line connector (`_connect_stitch_group_with_point`) and `do_end_path`.
- Without these (both false, or first element & last element), the whole thing is a single left-to-right pass: the simple path in §4 top. **Port milestone 1 should be start/end = none**, then add as a later task.
- `start_point` also: with a `starting_point` command, `_connect_stitch_group_with_point` builds a runner along the centre line from the start point up to the first stitch of the first group.

Satin locks: no satin-specific lock default; uses element-level defaults (ties=0 -> half_stitch both ends, `force_lock_stitches`); the engine's `StitchGroup.lockStart/lockEnd` fields cover it.
`embroider()` (EL:752-775) afterwards sets `trim_after`, `min_jump_stitch_length`, per-stitch `min_stitch_length` (engine ignores per-stitch).

## 5. Geometry operations needed (decision: pure TS)

All satin geometry is polyline-only; no polygons, no offset/buffer (except deferred stroke-satin). Everything on LineStrings:
| shapely op (where) | what to implement in TS |
|---|---|
| `LineString.length`, `.interpolate(d)`, `.interpolate(t, normalized)` | cumulative-length table + lerp; clamp t |
| `.project(point)` (flattened_sections, split, _split_linestring) | nearest point on polyline, return arc-length (first minimal if ties) |
| `substring(line, a, b)` incl. negative b (push comp, underlay trim) | arc-length slice, new end vertices inserted |
| `cut` / `cut_multiple` (GEO) | literal port, see §1 quirks |
| `nearest_points(rung, rail)` (flattened_sections; also start/end point selection) | closest pair between 2 polylines: O(n*m) segment-segment distance; closest point on the rail |
| `rung.intersection(MultiLineString(rails))` count | count of proper crossings; need only "count > 2" and Point-vs-not for warnings; **touching/collinear** cases differ between GEOS and naive crossing counts (rung endpoints exactly on rails are typical for font glyphs!). Use inclusive segment intersection and dedupe points within 1e-9 |
| `a.intersects(b)` (rail_indices) | any segment pair intersects (inclusive) |
| `LineString.distance(Point)`, `Point.distance(Point)` | trivial |
| `scale(rung, 1.1)` about bbox centre | trivial |
| `set_precision(.., 1e-5)` | round coords to 1e-5; also removes consecutive duplicates (GEOS valid_output) - keep rails from collapsing |
| `.reverse()`, `.coords` | trivial |
`Geom` (GEOS) is **not needed** for the core port: no `project`/`interpolate` need beyond what is simple to write (and `Geom` is handle-based/async-loaded; per-stitch calls would be
slow and awkward). The only GEOS-worthy piece is stroke-to-satin `offset_curve` (S2S:100-110) and `compensated_shape.distance` in start-point choice - both defer-able; `buffer` on a line
approximates but doesn't equal one-sided `offset_curve`. Recommended new module: `geometry/polyline.ts` (length table, interpolate, project, substring, cut, cutMultiple, nearestPoints, intersectsCount) with exhaustive unit tests, usable by other elements.

## 6. Font glyph findings (`/opt/inkstitch/fonts/src/<id>/ltr.svg.xz` + `font.json.xz` + `LICENSE`)

Layout: one `<g inkscape:label="GlyphLayer-<char>">` per glyph (viewBox 90x90 for medium_font; size 15.24 mm nominal), **no transforms on glyph groups/paths** in sampled fonts.
Each glyph path = **one `<path>` per satin column** with `d` using relative `m/c/h/v/l` (`d` length: median ~110 B, max ~2.9 KB in medium_font; ~400 B median in tt_masters).
Whole font files decompressed: medium_font 430 KB (100 glyphs, 245 satin paths, ~1.7 KB/glyph), tt_masters ~650 KB (115 glyphs), initials_medium 940 KB (48 glyphs, big because of Inkscape metadata), small_font 465 KB; heavy ones are 2-8 MB (mimosa, handkerchief) - avoid.
The glyph `ltr.svg` also carries non-satin helper paths (e.g. tt_masters has plain paths per satin - probably the outline reference/guides; ignore paths lacking `inkstitch:satin_column`).

Attribute frequencies across all satin fonts (counted over 20 141 satin paths in 20 fonts): `satin_column` 20141, `reverse_rails` 19238 (almost always `none`), `max_stitch_length_mm` 16362,
`running_stitch_length_mm` 16063, `zigzag_spacing_mm` 13673, `pull_compensation_mm` 13447, `running_stitch_tolerance_mm` 13302, `ties` 7349 (value `3` = neither), `zigzag_underlay` 6076,
`contour_underlay` 4623, `zigzag_underlay_max_stitch_length_mm` 4450, `zigzag_underlay_inset_mm` 3362, `center_walk_underlay` 2837, `force_lock_stitches` 2019, `split_method` 1791 (`staggered` in neon/circular_3letters/medium_font, `simple` in invercelia, `default` once),
`start/end_at_nearest_point` 1557, `pull_compensation_percent` 758, `lock_start/lock_end` ~800, `contour_underlay_stitch_tolerance_mm` 599, `contour_underlay_inset_mm` 492, `center_walk_underlay_stitch_length_mm` 460,
`contour_underlay_stitch_length_mm` 357, `short_stitch_distance_mm`+`short_stitch_inset` ~370 each, `satin_method` 242 (zigzag), `swap_satin_rails` 210, `random_split_phase` 151,
stale `e_stitch="False"` attr 3x (not a real param; e/s stitch methods are **never** selected by any glyph, only `satin_method=zigzag` in `colorful`), `random_split_jitter_percent` 2, `split_staggers` 2, `random_width_increase_percent` 1. Non-satin helper attrs also appear (`min_stitch_length_mm`, `min_jump_stitch_length_mm`, `color_sort_index`, `fill_underlay*`, `repeats`).
=> **random_* params are essentially unused in real glyphs; `random_split_phase` appears in one font (invercelia).** Booleans are written `True`/`False` (Python capitalisation).
Rail structure seen: 3 subpaths (2 rails + 1 rung: crossbars, straight legs), 5 subpaths (2 rails + 3 rungs: O, S, g), 6-9 subpaths (initials: several rungs); 2-subpath old-style satins are rare in fonts.
In `medium_font` **O** the two rails are closed rings (start == end, no `z`) and the 3 rungs are short `h`/`l` segments crossing both rails - a nice closed-loop case.

### Recommended corpus (all SIL OFL 1.1; verified from each `LICENSE`)
1. **medium_font** (Lex Neva, (c) 2017; OFL 1.1). Contour underlay (+ optional centre-walk/zigzag flags on), zigzag_spacing 0.4, pull comp 0.2 mm, `reverse_rails=none`, start/end nearest = false (simple path).
   - `A` -> `path7548-7` (3 subpaths: 2 horizontal rails + vertical rung = crossbar; tests 3-path rule + straight rails), `path7550-3`/`path7570-6` (diagonal legs, 1 rung).
   - `O` -> `path7411` (5 subpaths: 2 closed-loop Bezier rails + 3 rungs; curves, rail starts == ends).
   - `S` -> `path7419` (5 subpaths, 4-segment Bezier rails + rungs; strong curvature / spacing revision; also `g` `path9375`/`path6095` with `min_jump_stitch_length_mm`=5).
2. **tt_masters** (TT Masters Demo, OFL 1.1). Exercises `short_stitch_distance_mm=0.25`, `short_stitch_inset=14`, `max_stitch_length_mm=9`, `swap_satin_rails`, `ties=2/3`, `force_lock_stitches`, `zigzag_underlay_max_stitch_length_mm=5`, contour underlay; defaults for start/end nearest (true).
   - `A` -> `path262` (3 subpaths, `swap_satin_rails=True`), `path233` (3 subpaths, long Bezier rails 6/8 segments), `path292` (force_lock, ties=2).
   - `S` -> `path841` (6 subpaths; swap_rails + force_lock; the hardest here), `path223` (3 subpaths).
3. **initials_medium** (Sortefax derivative, OFL 1.1). **Zigzag underlay** (`zigzag_underlay=True`, inset 0.1 mm, `zigzag_underlay_max_stitch_length_mm=7`, `pull_compensation_mm=.5`, `max_stitch_length_mm=7`), `ties=3`; tests multi-rung (7-9 subpaths) with mixed Bezier counts.
   - `A` -> `path4003` (9 subpaths), `path3989` (7), `path102447` (3: minimal); `S` -> `path168007` (5 subpaths), `path165630`.
   Optional 4th: `kum_tsoan_AGS` (OFL) = font with centre-walk + contour + zigzag all enabled (53 elements) for combined-underlay ordering.
Avoid for corpus: `precious` (GPL), CC-BY-NC-SA fonts (`flowery_*`, `handkerchief`, `priscilla`, `nautical`, `very_crossy`, `ladies_present`, `magic_crosses`), CC-BY-SA (`emilio_20*`, `dejavufont`, `geneva_*`, `gingo200`) unless share-alike is acceptable.
Extraction helper already at `<scratchpad>/glyphs.py` (ElementTree over `inkscape:label="GlyphLayer-X"` groups). Test fixtures should store the satin `d` strings and attributes verbatim and the Ink/Stitch-generated stitches (via the same oracle/corpus mechanism the stroke corpus uses: `test/corpus/<name>`, `tools/oracle/*.py`).

## 7. Suggested task breakdown

1. **`geometry/polyline.ts`**: length table, interpolate (abs/normalized), project, substring (neg end), `cut`/`cutMultiple` (literal), `nearestPoints`, segment-intersection counting, scale-about-centre, snap(1e-5). Unit tests incl. quirks (null in middle). Pure TS, no GEOS.
2. **`offsetPoints` + `stitchDistance` + `SatinProcessor` (no random)**: GEO:225 + SC:1215 + SC:2044. Table tests with hand numbers (contract past midpoint, collapse to centre point).
3. **Input classification**: `railIndices`, `reverseRails` (automatic sampling), swap, `synthesizeRungs` (needs un-flattened end-points from `svgPath` parse: **check the existing parser exposes node endpoints per subpath**), warnings/errors list. Tests: 2/3/4/5-path cases, closed-loop rails (medium_font O), hash ambiguity.
4. **`flattenedSections`** with push compensation (`applyPushComp`, `extendLine`). Tests: rungs at ends (null shifts), multiple-crossing rung ignored, negative push (extension).
5. **`plotPointsOnRails`**: exact port of §3.4. Golden tests against upstream `plot_points_on_rails` output on a straight ladder, a V, a curved O (extract pairs via the Python oracle; add a small `tools/oracle/satin_pairs.py`). **Highest-value, highest-risk task.**
6. **Top layer: `do_satin` + `get_split_points` (default non-random, simple, staggered) + `inset_short_stitches_sawtooth`** and the `connectAndAdd` helpers. Golden stitch lists vs Ink/Stitch for medium_font A/O/S and tt_masters A/S (short stitches, max_stitch_length=9).
7. **Underlays**: centre walk (repeats 1/2/3, position), contour (+ push on points, odd reverse), zigzag underlay (+ max stitch length), ordering and odd-repeat reversal. Golden tests with each flag combination on medium_font/initials_medium glyphs.
8. **`SatinParams` + attribute parsing + `satinToStitchGroup()`**: `inkstitch:*` attribute mapping (booleans `True`/`False`, split params, `_mm`), defaults table §2, assembly into one `StitchGroup` (locks/force-lock/min-jump pass-through), wiring into SVG routing (`satin_column=true` and >1 subpath) and `assemblePlan`.
9. **Alternate methods**: `zigzag` (also needed for zigzag-method contour trimming) then `e_stitch`, `s_stitch`. Low font usage (zigzag 241 paths in one font; e/s ~3). Do zigzag first, e/s last/optional.
10. **Start/end nearest point + split-at-end-point plumbing** (`start_point`, `end_point`, `findCutPoints`, `_split_linestring_at_end_point`, `_connect_stitch_group_with_point`, `_sort_stitch_groups`, `compensated_shape`, `next_stitch` approximation). Needed to match fonts that leave nearest-point on (tt_masters) when satins are chained; requires the neighbouring-element context in `assemblePlan`. Medium risk.
11. **Corpus tests**: extract glyph satins from the 3 recommended fonts, run via oracle to generate fixtures, add `test/corpus/satin-*`. Compare stitch coordinates with tolerance (~1e-3 mm) and counts.
12. (Deferred) stroke-satin (`convert_path_to_satin` w/ `offset_curve` -> would need GEOS or own offset), `random_*`/PRNG (blake2s counter), `random_split_phase`, `split()/reverse()/flip()` editing helpers (SC:938-1170, editor-only), commands.

### What is reasonable to defer
- `random_*` (width decrease/increase, zigzag spacing, split jitter/phase, seed): not used by fonts except `random_split_phase` in one font. If implemented later: blake2s counter PRNG (`utils/prng.py`): `uniform_ints = 8 uint32 from blake2s("/".join(args)).hexdigest()` 8-hex chunks, floats `/ (2**32-1)`.
- `e_stitch`, `s_stitch` (3 font hits), `zigzag` method (one font), commands, stroke satin, split/reverse/flip utilities, per-stitch min_stitch_length.
- Warnings except `NotStitchable`.

### Risks / gotchas
1. **px constants** (table in §0): convert, don't reuse. The `0.2` absolute interpolate and the `5 px` end-point threshold are easy to mis-scale.
2. **Un-flattened rail nodes** are needed for synthesized rungs (SC:754-757); confirm the SVG path parser keeps them (the engine currently exposes flattened subpaths).
3. **Quirks that change output**: `cut_multiple` null placement; contour inset reused as push comp on both sides; `center_walk_underlay_stitch_tolerance` unused; centre-line uses `running_stitch_tolerance` (code default 0.2 vs declared 0.1 - pick 0.2 when attribute missing since `get_float_param(..., 0.2)` fallback applies); zigzag-underlay inset default derived from contour even if contour off; S-stitch dead code; `do_zigzag` empty crash.
4. **GEOS vs naive predicates** (`intersects`, `intersection` multi-point counts, `nearest_points` tie-breaks) when rung endpoints lie exactly on rails (common in fonts). Use inclusive tests with ~1e-9 epsilon and compare with oracle.
5. **Spacing-revision loop** (`iterations <= 2`, `min(toTravel, 1-cursor)`) is easy to subtly mis-port; golden-test it on a V-shaped column and on S.
6. `StitchGroup +=` junction duplicate points and the plan duplicate filter (`<= min_stitch_len`, locks excluded): make sure `assemblePlan`'s filter runs after satin so duplicates vanish as upstream.
7. **Engine `Stitch` has no tags**: zigzag-method contour underlay needs the `peak_a/peak_b` stitches; use satin-internal tagged points.
8. Rail with <2 points or all-null sections -> upstream returns `[]` and raises NotStitchable; replicate (don't throw uncontrolled).
9. Glyph fonts scale attributes with the glyph (lettering scaling code outside satin_column.py); out of scope for the first port but mm params are absolute in the SVG.
