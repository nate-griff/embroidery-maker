import { describe, expect, it } from 'vitest';
import { eulerize, isEulerian } from '../../src/graph/euler';
import { GraphError, PointlessConceptError } from '../../src/graph/errors';
import { MultiGraph, nodeKey, type Node } from '../../src/graph/multigraph';
import { eulerizeCases, type EulerizeCase } from './fixture';

type Data = { weight?: number };
const mk = () => new MultiGraph<Node, Data>(nodeKey);
const N = (i: number): Node => [i, 0];

function build(c: EulerizeCase): MultiGraph<Node, Data> {
  const g = mk();
  for (const v of c.isolated) g.addNode(v);
  for (const { u, v, key } of c.ops) {
    g.addEdge(u, v, key ?? undefined);
  }
  return g;
}

describe('isEulerian / eulerize (hand-written)', () => {
  it('isEulerian: a cycle is, a path is not, an empty graph throws', () => {
    const cyc = mk();
    for (let i = 0; i < 4; i++) cyc.addEdge(N(i), N((i + 1) % 4));
    expect(isEulerian(cyc)).toBe(true);
    const path = mk();
    path.addEdge(N(0), N(1));
    expect(isEulerian(path)).toBe(false);
    expect(() => isEulerian(mk())).toThrow(PointlessConceptError);
  });

  it('eulerize throws for an empty graph', () => {
    expect(() => eulerize(mk())).toThrow(GraphError);
  });

  it('eulerize throws for a disconnected graph', () => {
    const g = mk();
    g.addEdge(N(0), N(1));
    g.addEdge(N(5), N(6));
    expect(() => eulerize(g)).toThrow(GraphError);
  });

  it('eulerize of a path doubles it, with automatic keys', () => {
    const g = mk();
    g.addEdge(N(0), N(1));
    g.addEdge(N(1), N(2));
    const h = eulerize(g);
    expect(h.edges().map(([u, v, k]) => [nodeKey(u), nodeKey(v), k])).toEqual([
      ['0,0', '1,0', 0],
      ['0,0', '1,0', 1],
      ['1,0', '2,0', 0],
      ['1,0', '2,0', 1],
    ]);
    expect(isEulerian(h)).toBe(true);
    expect(g.numberOfEdges()).toBe(2); // input untouched
  });

  it('an already-Eulerian graph comes back as a copy', () => {
    const g = mk();
    for (let i = 0; i < 3; i++) g.addEdge(N(i), N((i + 1) % 3));
    const h = eulerize(g);
    expect(h).not.toBe(g);
    expect(h.numberOfEdges()).toBe(3);
  });
});

describe('eulerize vs networkx 3.6.1', () => {
  it('has fixture cases', () => {
    expect(eulerizeCases.length).toBeGreaterThanOrEqual(23);
    // of the 20 random cases, euler14 happens to have no odd node, so 19 exercise the matching
    // (#32); the fill-like and named cases add more
    const random = eulerizeCases.filter((c) => /^euler\d\d$/.test(c.name));
    expect(random).toHaveLength(20);
    expect(random.filter((c) => c.odd.length > 0).map((c) => c.name)).toHaveLength(19);
    expect(random.find((c) => c.odd.length === 0)?.name).toBe('euler14');
  });
  for (const c of eulerizeCases) {
    it(c.name, () => {
      const g = build(c);
      expect(g.nodes().map(nodeKey)).toEqual(c.nodes.map((n) => nodeKey(n)));
      if (c.result === 'error') {
        expect(() => eulerize(g)).toThrow();
        return;
      }
      const before = g.numberOfEdges();
      const h = eulerize(g);
      expect(g.numberOfEdges()).toBe(before);
      expect(h.nodes().map(nodeKey)).toEqual(c.result.nodes.map((n) => nodeKey(n)));
      const got = h.edges().map(([u, v, k]) => [nodeKey(u), nodeKey(v), k]);
      const want = c.result.edges.map(([u, v, k]) => [nodeKey(u), nodeKey(v), k]);
      expect(got).toEqual(want);
      expect(isEulerian(h)).toBe(true);
      expect(isEulerian(h)).toBe(c.result.isEulerian);
    });
  }
});
