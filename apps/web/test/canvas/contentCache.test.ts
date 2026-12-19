import { describe, expect, it } from 'vitest';
import { ContentCache } from '../../src/canvas/contentCache';

describe('ContentCache', () => {
  it('makes a value once per owner and key', () => {
    const c = new ContentCache<object, number>();
    const a = {};
    const b = {};
    let made = 0;
    const make = () => ++made;
    expect(c.get(a, 'k', make)).toBe(1);
    expect(c.get(a, 'k', make)).toBe(1);
    expect(c.get(b, 'k', make)).toBe(2); // another owner has its own values
    expect(c.get(a, 'j', make)).toBe(3);
  });

  it('drops the least recently used value past its size', () => {
    const c = new ContentCache<object, string>(2);
    const o = {};
    c.get(o, 'a', () => 'a1');
    c.get(o, 'b', () => 'b1');
    c.get(o, 'a', () => 'a2'); // a is now the newest
    c.get(o, 'c', () => 'c1'); // b goes
    expect(c.get(o, 'a', () => 'a3')).toBe('a1');
    expect(c.get(o, 'b', () => 'b2')).toBe('b2');
  });
});
