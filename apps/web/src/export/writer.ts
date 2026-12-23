// The file writers, loaded when the export screen opens rather than with the app (#71): they and
// pyembroidery's thread palettes are a sizeable part of the first download otherwise.
import { TooManyColorsError, writeEmbroidery, type FormatId, type PlanResult } from '@em/engine';
import { safeName } from '../doc/download';
import { ExportError } from './model';

/** The plan as a file of type `fmt`, named after the design. Throws ExportError for too many colours. */
export function exportFile(
  fmt: FormatId,
  result: PlanResult,
  name: string,
): { bytes: Uint8Array; fileName: string } {
  let bytes: Uint8Array;
  try {
    bytes = writeEmbroidery(fmt, { ...result.plan, name });
  } catch (e) {
    if (e instanceof TooManyColorsError) {
      throw new ExportError('too-many-colors', e.count, e.limit, { cause: e });
    }
    throw e;
  }
  return { bytes, fileName: `${safeName(name)}.${fmt}` };
}
