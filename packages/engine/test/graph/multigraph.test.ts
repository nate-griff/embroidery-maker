import { describe, expect, it } from 'vitest';
import { MultiGraph, nodeKey, type Node } from '../../src/graph/multigraph';
import { pathCases as allCases, type PathCase } from './fixture';
const cases = { cases: allCases };

type Data = { weight?: number };
type Row = [number[], number[], string | number, Data];

const mk = () => new MultiGraph<Node, Data>(nodeKey);
const a: Node = [0, 0];
const b: Node = [1, 0];
const c: Node = [2, 0];
const asKeys = (rows: [Node, Node, string | number, object][]) =>
  rows.map(([u, v, k]) => [nodeKey(u), nodeKey(v), k]);

describe('nodeKey', () => {
  it('normalises -0 to 0', () => {
    expect(nodeKey([-0, 1])).toBe(nodeKey([0, 1]));
    expect(nodeKey([1, -0])).toBe(nodeKey([1, 0]));
  });
  it('uses shortest round-trip number form', () => {
    expect(nodeKey([0.1, 1e21])).toBe('0.1,1e+21');
  });
});

describe('MultiGraph edge order (hand-written)', () => {
  it('lists parallel keys in insertion order, each undirected edge once', () => {
    const g = mk();
    expect(g.addEdge(a, b, 'x')).toBe('x');
    expect(g.addEdge(b, c)).toBe(0);
    // networkx new_edge_key: the pair already holds one key ('x'), so the next integer key is 1
    expect(g.addEdge(a, b)).toBe(1);
    expect(asKeys(g.edges())).toEqual([
      [nodeKey(a), nodeKey(b), 'x'],
      [nodeKey(a), nodeKey(b), 1],
      [nodeKey(b), nodeKey(c), 0],
    ]);
  });

  it('auto key skips used integer keys', () => {
    const g = mk();
    g.addEdge(a, b, 1);
    expect(g.addEdge(a, b)).toBe(2);
    g.addEdge(a, b, 3);
    expect(g.addEdge(a, b)).toBe(4);
  });

  it('removing the last key of a pair drops the neighbour; re-adding appends at the end', () => {
    const g = mk();
    g.addEdge(a, b);
    g.addEdge(a, c);
    g.removeEdge(a, b, 0);
    expect(g.neighbors(a)).toEqual([c]);
    expect(g.neighbors(b)).toEqual([]);
    g.addEdge(b, a);
    expect(g.neighbors(a)).toEqual([c, b]);
    expect(g.neighbors(b)).toEqual([a]);
    expect(asKeys(g.edges())).toEqual([
      [nodeKey(a), nodeKey(c), 0],
      [nodeKey(a), nodeKey(b), 0],
    ]);
  });

  it('re-adding an existing key updates data in place and keeps its position', () => {
    const g = mk();
    g.addEdge(a, b, 'p', { weight: 1 });
    g.addEdge(a, b, 'q');
    g.addEdge(b, a, 'p', { weight: 5 });
    expect(g.keys(a, b)).toEqual(['p', 'q']);
    expect(g.edgeData(a, b, 'p')).toEqual({ weight: 5 });
  });

  it('degree counts a self-loop twice', () => {
    const g = mk();
    g.addEdge(a, a);
    g.addEdge(a, b);
    g.addEdge(a, b);
    expect(g.degree(a)).toBe(4);
    expect(g.degree(b)).toBe(2);
    expect(g.edges().length).toBe(3);
  });

  it('treats -0 and 0 as one node and keeps the first-inserted object', () => {
    const g = mk();
    g.addNode([-0, 1]);
    g.addEdge([0, 1], [5, 5]);
    expect(g.numberOfNodes()).toBe(2);
    expect(Object.is(g.nodes()[0]![0], -0)).toBe(true);
    expect(g.hasNode([0, 1])).toBe(true);
  });

  it('edges(nbunch) follows nbunch order and skips unknown nodes', () => {
    const g = mk();
    g.addEdge(a, b);
    g.addEdge(b, c);
    expect(asKeys(g.edges([c, [9, 9], b]))).toEqual([
      [nodeKey(c), nodeKey(b), 0],
      [nodeKey(b), nodeKey(a), 0],
    ]);
  });

  it('removeEdgesFrom ignores missing edges; removeEdge throws on one', () => {
    const g = mk();
    g.addEdge(a, b);
    g.removeEdgesFrom([
      [a, b, 7],
      [a, c, 0],
      [a, b, 0],
    ]);
    expect(g.numberOfEdges()).toBe(0);
    expect(g.isEmpty()).toBe(true);
    expect(g.numberOfNodes()).toBe(2);
    expect(() => g.removeEdge(a, b, 0)).toThrow();
  });

  it('isEmpty is about edges, not nodes', () => {
    const g = mk();
    g.addNode(a);
    expect(g.isEmpty()).toBe(true);
    g.addEdge(a, a);
    expect(g.isEmpty()).toBe(false);
  });

  it('addNode merges data', () => {
    const g = new MultiGraph<Node, { w: number }>(nodeKey);
    g.addNode(a);
    g.addNode(a, { k: 1 } as never);
    expect(g.nodeData(a)).toEqual({ k: 1 });
  });

  it('copy is independent', () => {
    const g = mk();
    g.addEdge(a, b, 0, { weight: 2 });
    const h = g.copy();
    h.edgeData(a, b, 0).weight = 9;
    h.addEdge(b, c);
    expect(g.edgeData(a, b, 0).weight).toBe(2);
    expect(g.numberOfEdges()).toBe(1);
  });
});

describe('MultiGraph against networkx fixtures', () => {
  function build(c: PathCase) {
    const g = mk();
    for (const n of c.isolated) g.addNode(n as unknown as Node);
    for (const op of c.ops) {
      const k = g.addEdge(
        op.u as unknown as Node,
        op.v as unknown as Node,
        (op.key ?? undefined) as string | number | undefined,
        { ...op.data } as Data,
      );
      expect(k).toBe(op.assigned);
    }
    for (const r of c.removals)
      g.removeEdge(r.u as unknown as Node, r.v as unknown as Node, r.key as string | number);
    return g;
  }
  const full = (rows: [Node, Node, string | number, object][]) =>
    rows.map(([u, v, k, d]) => [nodeKey(u), nodeKey(v), k, d]);
  const fullRows = (rows: Row[]) =>
    rows.map(([u, v, k, d]) => [
      nodeKey(u as unknown as Node),
      nodeKey(v as unknown as Node),
      k,
      d,
    ]);

  it('has the fixtures', () => expect(cases.cases.length).toBeGreaterThanOrEqual(30));

  for (const c of cases.cases) {
    it(`${c.name}: nodes, edges, degrees, copy, fromGraph`, () => {
      const g = build(c);
      expect(g.nodes().map(nodeKey)).toEqual(c.nodes.map((n) => nodeKey(n as unknown as Node)));
      expect(full(g.edges())).toEqual(fullRows(c.edges as Row[]));
      expect(g.numberOfEdges()).toBe(c.edges.length);
      expect(g.nodes().map((n) => [nodeKey(n), g.degree(n)])).toEqual(
        c.degree.map(([n, d]) => [nodeKey(n as unknown as Node), d]),
      );
      // neighbour order is what copy() and MultiGraph(G) can change, and what BFS paths follow
      const adjOf = (h: MultiGraph<Node, Data>) =>
        h.nodes().map((n) => [nodeKey(n), h.neighbors(n).map(nodeKey)]);
      const adjRows = (rows: [number[], number[][]][]) =>
        rows.map(([n, nb]) => [
          nodeKey(n as unknown as Node),
          nb.map((m) => nodeKey(m as unknown as Node)),
        ]);
      expect(adjOf(g)).toEqual(adjRows(c.adj));
      expect(adjOf(g.copy())).toEqual(adjRows(c.copyAdj));
      expect(adjOf(MultiGraph.fromGraph(g))).toEqual(adjRows(c.fromGraphAdj));
      expect(full(g.copy().edges())).toEqual(fullRows(c.copyEdges as Row[]));
      expect(full(MultiGraph.fromGraph(g).edges())).toEqual(fullRows(c.fromGraphEdges as Row[]));
    });
  }

  cases.cases.forEach((c, i) => {
    it(`${c.name}: compose with ${c.composeWith}`, () => {
      const other = cases.cases[(i + 1) % cases.cases.length]!;
      const h = MultiGraph.compose(build(c), build(other));
      expect(h.nodes().map(nodeKey)).toEqual(
        c.composeNodes.map((n) => nodeKey(n as unknown as Node)),
      );
      expect(full(h.edges())).toEqual(fullRows(c.composeEdges as Row[]));
    });
  });
});
