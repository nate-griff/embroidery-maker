// A small cache keyed by what a value is made from, not by object identity (original code).
//
// The store clones the document on every edit and pointermove (`change`, `mutate`), so a cache
// keyed by the object itself misses for every object after any change (#26). Keying by the fields
// that make the value keeps a hit across clones, and an object nobody changed keeps its layout.

/** How many values one owner keeps; the least recently used is dropped past this. */
export const CONTENT_CACHE_MAX = 256;

/**
 * Values per owner (a measurer, a font), each owner's values keyed by a content string and kept
 * in least-recently-used order. An owner nobody holds any more is dropped with its values.
 */
export class ContentCache<O extends object, V> {
  private readonly byOwner = new WeakMap<O, Map<string, V>>();

  constructor(private readonly max = CONTENT_CACHE_MAX) {}

  /** The value for `key` under `owner` if there is one, without making it or refreshing it. */
  peek(owner: O, key: string): V | undefined {
    return this.byOwner.get(owner)?.get(key);
  }

  /** Puts `v` in as the newest value for `key` under `owner`. */
  set(owner: O, key: string, v: V): void {
    let m = this.byOwner.get(owner);
    if (m === undefined) this.byOwner.set(owner, (m = new Map()));
    m.delete(key);
    m.set(key, v);
    if (m.size > this.max) m.delete(m.keys().next().value as string);
  }

  /** The value for `key` under `owner`, made by `make` the first time. */
  get(owner: O, key: string, make: () => V): V {
    let m = this.byOwner.get(owner);
    if (m === undefined) this.byOwner.set(owner, (m = new Map()));
    const hit = m.get(key);
    if (hit !== undefined) {
      // move it to the newest end
      m.delete(key);
      m.set(key, hit);
      return hit;
    }
    const v = make();
    m.set(key, v);
    if (m.size > this.max) m.delete(m.keys().next().value as string);
    return v;
  }
}
