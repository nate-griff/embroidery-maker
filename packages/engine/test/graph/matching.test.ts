import { describe, expect, it } from 'vitest';
import { SimpleWeightedGraph, maxWeightMatching } from '../../src/graph/matching';
import { matchingCases } from './fixture';

const mk = () => new SimpleWeightedGraph<number>(String);
const norm = (m: readonly (readonly [number, number])[]) =>
  m.map(([a, b]) => (a < b ? [a, b] : [b, a])).sort((p, q) => p[0]! - q[0]! || p[1]! - q[1]!);

describe('SimpleWeightedGraph', () => {
  it('keeps nodes and neighbours in insertion order; a re-added edge updates in place', () => {
    const g = mk();
    g.addEdge(3, 1, { weight: 5 });
    g.addEdge(3, 2, { weight: 6 });
    g.addEdge(1, 3, { weight: 9 });
    expect(g.nodes()).toEqual([3, 1, 2]);
    expect(g.neighbors(3)).toEqual([1, 2]);
    expect(g.edgeData(3, 1).weight).toBe(9);
    expect(g.edgeData(1, 3).weight).toBe(9);
  });
});

describe('maxWeightMatching (hand-written)', () => {
  it('returns nothing for an empty graph', () => {
    expect(maxWeightMatching(mk())).toEqual([]);
  });

  it('a path 0-1-2-3 with weights 1, 3, 1 matches the middle edge only', () => {
    const g = mk();
    g.addEdge(0, 1, { weight: 1 });
    g.addEdge(1, 2, { weight: 3 });
    g.addEdge(2, 3, { weight: 1 });
    expect(norm(maxWeightMatching(g))).toEqual([[1, 2]]);
  });

  it('maxcardinality prefers two edges to the heavy middle one', () => {
    const g = mk();
    g.addEdge(0, 1, { weight: 1 });
    g.addEdge(1, 2, { weight: 3 });
    g.addEdge(2, 3, { weight: 1 });
    expect(norm(maxWeightMatching(g, true))).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it('a triangle plus a pendant picks the heavier legal pair', () => {
    // triangle 0-1-2 (weights 4, 5, 6) with pendant 2-3 (weight 7): {2,3} + {0,1} = 11 beats {1,2} = 5
    const g = mk();
    g.addEdge(0, 1, { weight: 4 });
    g.addEdge(1, 2, { weight: 5 });
    g.addEdge(0, 2, { weight: 6 });
    g.addEdge(2, 3, { weight: 7 });
    expect(norm(maxWeightMatching(g))).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it('handles a blossom (odd cycle with a tail)', () => {
    // 5-cycle of weight 10 with a tail 4-5 of weight 11
    const g = mk();
    for (let i = 0; i < 5; i++) g.addEdge(i, (i + 1) % 5, { weight: 10 });
    g.addEdge(4, 5, { weight: 11 });
    // the unique optimum, 31: the tail plus two cycle edges clear of node 4 (#32)
    expect(norm(maxWeightMatching(g))).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
    ]);
  });

  it('ignores self-loops', () => {
    const g = mk();
    g.addEdge(0, 0, { weight: 50 });
    g.addEdge(0, 1, { weight: 1 });
    expect(norm(maxWeightMatching(g))).toEqual([[0, 1]]);
  });
});

describe('maxWeightMatching vs networkx 3.6.1', () => {
  it('has fixture cases', () => {
    expect(matchingCases.length).toBeGreaterThanOrEqual(40);
  });
  for (const c of matchingCases) {
    it(`${c.name}${c.maxCardinality ? ' (maxcardinality)' : ''}`, () => {
      const g = mk();
      for (const v of c.isolated) g.addNode(v);
      for (const [u, v, weight] of c.ops) g.addEdge(u, v, { weight });
      expect(g.nodes()).toEqual(c.nodes);
      expect(norm(maxWeightMatching(g, c.maxCardinality))).toEqual(c.matching);
    });
  }
});
