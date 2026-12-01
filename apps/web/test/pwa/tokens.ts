import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** A CSS custom property's value from src/styles/tokens.css. */
export function cssToken(name: string): string {
  const css = readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8');
  const m = css.match(new RegExp(`${name}:\\s*([^;]+);`));
  if (!m) throw new Error(`no ${name} in tokens.css`);
  return m[1]!.trim();
}
