import { describe, expect, it } from 'vitest';
import { MultiGraph, nodeKey, type Node } from '../../src/graph/multigraph';
import {
  NoPathError,
  bidirectionalDijkstra,
  bidirectionalShortestPath,
  isConnected,
  shortestPath,
} from '../../src/graph/paths';
import { pathCases as allCases } from './fixture';
const cases = { cases: allCases };

type Data = { weight?: number };
const mk = () => new MultiGraph<Node, Data>(nodeKey);
const N = (i: number): Node => [i, 0];
const keys = (p: readonly Node[]) => p.map(nodeKey);
const jk = (p: number[][]) => p.map((n) => nodeKey(n as unknown as Node));

describe('paths (hand-written)', () => {
  it('isConnected throws on an empty graph, is true for one node', () => {
    expect(() => isConnected(mk())).toThrow();
    const g = mk();
    g.addNode(N(0));
    expect(isConnected(g)).toBe(true);
    g.addNode(N(1));
    expect(isConnected(g)).toBe(false);
  });

  it('unweighted path expands the forward fringe on ties', () => {
    // two equal routes 0-1-3 and 0-2-3: forward expands 0 first and meets via neighbour order
    const g = mk();
    g.addEdge(N(0), N(1));
    g.addEdge(N(0), N(2));
    g.addEdge(N(1), N(3));
    g.addEdge(N(2), N(3));
    expect(keys(bidirectionalShortestPath(g, N(0), N(3)))).toEqual(keys([N(0), N(1), N(3)]));
  });

  it('source equal to target', () => {
    const g = mk();
    g.addNode(N(0));
    expect(bidirectionalShortestPath(g, N(0), N(0))).toEqual([N(0)]);
    expect(bidirectionalDijkstra(g, N(0), N(0))).toEqual([0, [N(0)]]);
  });

  it('weighted multigraph uses the minimum parallel weight, default 1', () => {
    const g = mk();
    g.addEdge(N(0), N(1), 0, { weight: 5 });
    g.addEdge(N(0), N(1), 1, { weight: 2 });
    g.addEdge(N(1), N(2));
    const [d, p] = bidirectionalDijkstra(g, N(0), N(2));
    expect(d).toBe(3);
    expect(p.length).toBe(3);
  });

  it('shortestPath without weight is unweighted, with weight is dijkstra', () => {
    const g = mk();
    g.addEdge(N(0), N(3), 0, { weight: 100 });
    g.addEdge(N(0), N(1), 0, { weight: 1 });
    g.addEdge(N(1), N(2), 0, { weight: 1 });
    g.addEdge(N(2), N(3), 0, { weight: 1 });
    expect(shortestPath(g, N(0), N(3)).length).toBe(2);
    expect(shortestPath(g, N(0), N(3), 'weight').length).toBe(4);
  });

  it('throws NoPathError when unreachable', () => {
    const g = mk();
    g.addNode(N(0));
    g.addNode(N(1));
    expect(() => bidirectionalShortestPath(g, N(0), N(1))).toThrow(NoPathError);
    expect(() => bidirectionalDijkstra(g, N(0), N(1))).toThrow(NoPathError);
  });
});

describe('paths against networkx fixtures', () => {
  for (const c of cases.cases) {
    it(`${c.name}: isConnected and shortest paths`, () => {
      const g = mk();
      for (const n of c.isolated) g.addNode(n as unknown as Node);
      for (const op of c.ops)
        g.addEdge(
          op.u as unknown as Node,
          op.v as unknown as Node,
          (op.key ?? undefined) as string | number | undefined,
          { ...op.data } as Data,
        );
      for (const r of c.removals)
        g.removeEdge(r.u as unknown as Node, r.v as unknown as Node, r.key as string | number);
      expect(isConnected(g)).toBe(c.isConnected);
      for (const p of c.pairs) {
        const s = p.s as unknown as Node;
        const t = p.t as unknown as Node;
        if (p.unweighted === 'NoPath') {
          expect(() => shortestPath(g, s, t)).toThrow(NoPathError);
        } else {
          expect(keys(shortestPath(g, s, t))).toEqual(jk(p.unweighted as number[][]));
        }
        if (p.weighted === 'NoPath') {
          expect(() => shortestPath(g, s, t, 'weight')).toThrow(NoPathError);
        } else {
          const w = p.weighted as { dist: number; path: number[][] };
          const [dist, path] = bidirectionalDijkstra(g, s, t);
          expect(dist).toBe(w.dist);
          expect(keys(path)).toEqual(jk(w.path));
          expect(keys(shortestPath(g, s, t, 'weight'))).toEqual(jk(w.path));
        }
      }
    });
  }
});
