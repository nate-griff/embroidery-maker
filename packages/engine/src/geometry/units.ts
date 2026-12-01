// Unit constants shared by the stitch generators. The engine works in float millimetres; Ink/Stitch
// works in SVG user units (px, 96 per inch).

/** One upstream user unit (px) in mm. Every hard-coded upstream px length is written `n * PX`. */
export const PX = 25.4 / 96;
