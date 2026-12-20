// What Open takes, and how a chosen file is sorted (#80). Not in legacy: its file input listed
// only `.json`.
import { isStitchFileName, STITCH_EXTENSIONS } from './stitchFile';

/** The file types Open lists for the picker, where the picker honours them. */
export const OPEN_TYPES: readonly string[] = ['.json', 'application/json', ...STITCH_EXTENSIONS];

type NavLike = Pick<Navigator, 'userAgent' | 'maxTouchPoints'>;

/**
 * An iPhone or iPad. iPadOS Safari asks for desktop pages as a Mac, so a "Macintosh" with a touch
 * screen counts too (no Mac has one).
 */
export function isAppleTouch(nav: NavLike): boolean {
  if (/iPhone|iPad|iPod/.test(nav.userAgent)) return true;
  return /Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1;
}

/**
 * The Open input's `accept`. iOS turns `accept` into system file types and greys out any file
 * whose extension it has no type for, which is every embroidery format (.pes, .dst, .vp3...), so
 * there the picker takes any file and Open checks it after (`openKind`). Elsewhere the list stays,
 * and a file picked under "All files" is checked the same way.
 */
export function openAccept(
  nav: NavLike | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): string | undefined {
  if (nav && isAppleTouch(nav)) return undefined;
  return OPEN_TYPES.join(',');
}

export type OpenKind = 'design' | 'stitches' | 'picture' | 'unsupported';

/** What a chosen file is: a saved design, an embroidery file, a picture, or none of them. */
export function openKind(f: Pick<File, 'name' | 'type'>): OpenKind {
  if (isStitchFileName(f.name)) return 'stitches';
  if (f.name.toLowerCase().endsWith('.json') || f.type === 'application/json') return 'design';
  if (f.type.startsWith('image/')) return 'picture';
  return 'unsupported';
}
