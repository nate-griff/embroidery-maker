// Typed errors thrown at the engine boundary, so the UI can tell a bad design from a bad file.

/**
 * The plan handed to a writer cannot be written: a non-finite coordinate or thread color, an
 * unknown command, or more colors than the format can store. Nothing was written.
 */
export class InvalidPlanError extends Error {
  override name = 'InvalidPlanError';
}

/** The plan needs more color blocks than the format stores (PES/PEC: 255 threads, so 254 color changes). */
export class TooManyColorsError extends InvalidPlanError {
  override name = 'TooManyColorsError';
  constructor(
    readonly count: number,
    readonly limit: number,
    format: string,
  ) {
    super(`too many colors for ${format} (${count}); the limit is ${limit}`);
  }
}

/**
 * A file could not be read: wrong magic bytes, truncated, or otherwise malformed. `cause` holds
 * the underlying error when there is one.
 */
export class CorruptFileError extends Error {
  override name = 'CorruptFileError';
}

/** An SVG path or transform string is malformed (bad command, missing numbers, non-finite value). */
export class InvalidPathError extends Error {
  override name = 'InvalidPathError';
}

/**
 * A design file or document cannot be used: not a design from this app, made by a newer version,
 * or an object without the numbers the engine needs (a non-finite position or size, broken data).
 */
export class InvalidDesignError extends Error {
  override name = 'InvalidDesignError';
}

/**
 * A lettering font bundle cannot be used: a wrong `bundleVersion`, ids that disagree, a missing or
 * mistyped field, a non-finite number, an unknown element kind, a bad colour, duplicate glyph
 * names or unparseable path data (then `cause` is the `InvalidPathError`).
 */
export class InvalidFontError extends Error {
  override name = 'InvalidFontError';
}

/**
 * Planning stopped because the caller's signal aborted (the design changed). Named `AbortError`,
 * like the platform's own, so `e.name === 'AbortError'` tells it apart from a real failure.
 */
export class PlanAbortedError extends Error {
  override name = 'AbortError';
  constructor() {
    super('planning aborted');
  }
}
