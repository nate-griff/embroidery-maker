import { describe, expect, it, vi } from 'vitest';
import { InvalidDesignError } from '../../src/errors';
import { emptyDesign, readDesignFile, writeDesignFile } from '../../src/design/file';
import { MIGRATIONS, migrateDesign } from '../../src/design/migrate';
import { DESIGN_VERSION } from '../../src/design/types';
import { legacyDesign } from './legacyFixture';

describe('design migrations', () => {
  it('has a step from every older version up to the current one', () => {
    for (let v = 1; v < DESIGN_VERSION; v++)
      expect(MIGRATIONS[v], `from v${v}`).toBeTypeOf('function');
  });

  it('treats a file with no v as legacy v1, and upgrades it', () => {
    const d = legacyDesign();
    delete d.v;
    expect(migrateDesign(d).doc).toEqual(migrateDesign(legacyDesign()).doc);
    expect(migrateDesign(d).from).toBe(1);
  });

  it('reads a current file without changing it', () => {
    const { doc } = migrateDesign(legacyDesign());
    const again = migrateDesign(JSON.parse(writeDesignFile(doc)));
    expect(again.from).toBe(DESIGN_VERSION);
    expect(again.doc).toEqual(doc);
  });

  it('writes the current version, with the legacy envelope keys', () => {
    const out = JSON.parse(writeDesignFile(emptyDesign())) as Record<string, unknown>;
    expect(Object.keys(out).sort()).toEqual(['app', 'fabric', 'hoop', 'name', 'objects', 'v']);
    expect(out.v).toBe(DESIGN_VERSION);
  });

  it('strips runtime keys on write', () => {
    const doc = migrateDesign(legacyDesign()).doc;
    (doc.objects[0] as unknown as Record<string, unknown>)._fit = 30;
    const out = JSON.parse(writeDesignFile(doc)) as { objects: Record<string, unknown>[] };
    expect(out.objects[0]).not.toHaveProperty('_fit');
  });

  it('migrates legacy font names to font ids', () => {
    const d = legacyDesign();
    const text = (id: number, font: string) => ({
      ...(d.objects as Record<string, unknown>[])[0]!,
      id,
      font,
    });
    d.objects = [text(1, 'fredoka'), text(2, 'caffeine_KOR'), text(3, 'comic-zz')];
    const r = migrateDesign(d);
    expect(r.doc.v).toBe(4);
    expect(r.doc.objects.map((o) => (o.type === 'text' ? o.font : ''))).toEqual([
      'fredoka',
      'caffeine_KOR',
      'fredoka',
    ]);
    expect(r.notes.filter((n) => n.code === 'font-replaced')).toEqual([
      { code: 'font-replaced', index: 2, objectId: 3, from: 'comic-zz', to: 'fredoka' },
    ]);
  });

  it('upgrades a v2 file and leaves a v4 file alone', () => {
    const v2 = { ...legacyDesign(), v: 2 };
    const r = migrateDesign(v2);
    expect(r.from).toBe(2);
    expect(r.doc.v).toBe(4);
    expect(migrateDesign({ ...v2, v: 4 }).doc).toEqual(r.doc);
    // no step runs on a current file (#64): a font name only the v2-to-v3 step replaces stays,
    // with no note, and no step function is called
    const d = legacyDesign();
    d.objects = [{ ...(d.objects as Record<string, unknown>[])[0]!, id: 1, font: 'comic-zz' }];
    const steps = Object.keys(MIGRATIONS).map(Number);
    const spied = steps.map((k) => vi.spyOn(MIGRATIONS as Record<number, () => unknown>, k));
    try {
      const v4 = migrateDesign({ ...d, v: 4 });
      for (const s of spied) expect(s).not.toHaveBeenCalled();
      expect(v4.notes.filter((n) => n.code === 'font-replaced')).toEqual([]);
      expect(v4.doc.objects[0]!.type === 'text' && v4.doc.objects[0]!.font).toBe('comic-zz');
      migrateDesign({ ...d, v: 2 });
      expect(spied[1]).toHaveBeenCalledTimes(1);
    } finally {
      for (const s of spied) s.mockRestore();
    }
  });

  it('a font note names the final id when the file id was a duplicate (#64)', () => {
    const d = legacyDesign();
    const text = (id: number, font: string) => ({
      ...(d.objects as Record<string, unknown>[])[0]!,
      id,
      font,
    });
    // the second object's id 1 is taken, so normalizeDesign gives it 2; the note must say 2
    d.objects = [text(1, 'fredoka'), text(1, 'comic-zz')];
    const r = migrateDesign({ ...d, v: 2 });
    expect(r.doc.objects.map((o) => o.id)).toEqual([1, 2]);
    expect(r.notes.find((n) => n.code === 'font-replaced')).toMatchObject({
      index: 1,
      objectId: 2,
    });
    // an invalid id too
    d.objects = [text(-5, 'comic-zz')];
    const bad = migrateDesign({ ...d, v: 2 });
    expect(bad.notes.find((n) => n.code === 'font-replaced')?.objectId).toBe(
      bad.doc.objects[0]!.id,
    );
  });

  it('round-trips through write and read', () => {
    const text = writeDesignFile(migrateDesign(legacyDesign()).doc);
    expect(writeDesignFile(readDesignFile(text).doc)).toBe(text);
  });

  it('refuses a file from a newer version', () => {
    expect(() => migrateDesign({ app: 'embroidery-maker', v: DESIGN_VERSION + 1 })).toThrow(
      InvalidDesignError,
    );
  });

  it('reads an odd v as legacy, as legacy Open does', () => {
    expect(migrateDesign({ app: 'embroidery-maker', v: 'one', name: 'Odd' }).doc.name).toBe('Odd');
    expect(migrateDesign({ app: 'embroidery-maker', v: 0 }).from).toBe(1);
  });

  it('reads files from text', () => {
    const text = writeDesignFile(migrateDesign(legacyDesign()).doc);
    expect(readDesignFile(text).doc).toEqual(migrateDesign(legacyDesign()).doc);
    expect(() => readDesignFile('{')).toThrow(InvalidDesignError);
  });

  it('gives an empty design with legacy defaults', () => {
    expect(emptyDesign()).toEqual({
      app: 'embroidery-maker',
      v: DESIGN_VERSION,
      name: 'My design',
      hoop: 'medium',
      fabric: 'woven',
      objects: [],
    });
  });
});

describe('machine hoops in files', () => {
  const file = (hoop: string) =>
    JSON.stringify({
      app: 'embroidery-maker',
      v: 3,
      name: 'x',
      hoop,
      fabric: 'woven',
      objects: [],
    });

  it('keeps a machine hoop and writes v4', () => {
    const { doc } = readDesignFile(file('130x180'));
    expect(doc.hoop).toBe('130x180');
    expect(JSON.parse(writeDesignFile(doc)).v).toBe(4);
  });

  it('keeps a custom hoop from a v3 file, and writes v4', () => {
    const r = readDesignFile(file('180x240'));
    expect(r.doc.hoop).toBe('180x240');
    expect(r.from).toBe(3);
    expect(writeDesignFile(r.doc)).toContain('"v":4');
  });

  it('opens a landscape custom hoop on medium', () => {
    expect(readDesignFile(file('240x180').replace('"v":3', '"v":4')).doc.hoop).toBe('medium');
  });

  it('refuses a v5 file', () => {
    expect(() => readDesignFile(file('medium').replace('"v":3', '"v":5'))).toThrow(
      InvalidDesignError,
    );
  });

  it('migrates a legacy v1 file to v4, keeping its hoop', () => {
    const r = migrateDesign({ ...legacyDesign(), hoop: 'maxi' });
    expect(r.from).toBe(1);
    expect(r.doc.v).toBe(4);
    expect(r.doc.hoop).toBe('maxi');
  });

  it('opens an unknown hoop as medium', () => {
    expect(readDesignFile(file('brother-xyz')).doc.hoop).toBe('medium');
  });
});
