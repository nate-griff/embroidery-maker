import { describe, expect, it } from 'vitest';
import { MultiGraph, nodeKey, type Node } from '../../src/graph/multigraph';
import {
  GraphError,
  NoPathError,
  PointlessConceptError,
  bidirectionalDijkstra,
  bidirectionalShortestPath,
  isConnected,
  shortestPath,
} from '../../src/graph/paths';
import { buildPathGraph, pathCases, type JNode } from './fixture';

type Data = { weight?: number };
const mk = () => new MultiGraph<Node, Data>(nodeKey);
const N = (i: number): Node => [i, 0];
const keys = (p: readonly Node[]) => p.map(nodeKey);
const jk = (p: readonly JNode[]) => p.map((n) => nodeKey(n));

describe('paths (hand-written)', () => {
  it('isConnected throws on an empty graph, is true for one node', () => {
    expect(() => isConnected(mk())).toThrow(PointlessConceptError);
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
    // The forward fringe [1, 2] is then larger, so the reverse side expands 3 and meets the first
    // of 3's neighbours already reached: with 2-3 inserted before 1-3 the path goes through 2. So
    // the tie follows neighbour order, not node numbering (#32: one order alone couldn't tell).
    const h = mk();
    h.addEdge(N(0), N(1));
    h.addEdge(N(0), N(2));
    h.addEdge(N(2), N(3));
    h.addEdge(N(1), N(3));
    expect(keys(bidirectionalShortestPath(h, N(0), N(3)))).toEqual(keys([N(0), N(2), N(3)]));
  });

  it('graph errors are typed: NoPathError and NodeNotFoundError are GraphErrors (#32)', () => {
    const g = mk();
    g.addNode(N(0));
    g.addNode(N(1));
    expect(() => shortestPath(g, N(0), N(1))).toThrow(GraphError);
    expect(() => shortestPath(g, N(0), N(9))).toThrow(GraphError);
    expect(() => g.neighbors(N(9))).toThrow(GraphError);
    expect(() => g.edgeData(N(0), N(1), 0)).toThrow(GraphError);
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
  for (const c of pathCases) {
    it(`${c.name}: isConnected and shortest paths`, () => {
      const g = buildPathGraph(c);
      expect(isConnected(g)).toBe(c.isConnected);
      for (const p of c.pairs) {
        const s = p.s;
        const t = p.t;
        if (p.unweighted === 'NoPath') {
          expect(() => shortestPath(g, s, t)).toThrow(NoPathError);
        } else {
          expect(keys(shortestPath(g, s, t))).toEqual(jk(p.unweighted));
        }
        if (p.weighted === 'NoPath') {
          expect(() => shortestPath(g, s, t, 'weight')).toThrow(NoPathError);
        } else {
          const w = p.weighted;
          const [dist, path] = bidirectionalDijkstra(g, s, t);
          expect(dist).toBe(w.dist);
          expect(keys(path)).toEqual(jk(w.path));
          expect(keys(shortestPath(g, s, t, 'weight'))).toEqual(jk(w.path));
        }
      }
    });
  }
});
