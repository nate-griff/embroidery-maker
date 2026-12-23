// Ported from networkx 3.6.1 networkx/algorithms/euler.py (is_eulerian, eulerize) (BSD-3-Clause)
// Copyright (C) 2004-2025, NetworkX Developers
// Aric Hagberg <hagberg@lanl.gov>, Dan Schult <dschult@colgate.edu>, Pieter Swart <swart@lanl.gov>

import { GraphError } from './errors';
import { SimpleWeightedGraph, maxWeightMatching } from './matching';
import { MultiGraph } from './multigraph';
import { bidirectionalShortestPath, isConnected } from './paths';

/** networkx `is_eulerian` (undirected): every degree even and connected. Throws on an empty graph. */
export function isEulerian<N, E extends object>(g: MultiGraph<N, E>): boolean {
  return g.nodes().every((n) => g.degree(n) % 2 === 0) && isConnected(g);
}

/**
 * networkx `eulerize`: returns a new multigraph, the input with the edges of a minimum-length set
 * of shortest paths between its odd-degree nodes duplicated, so every degree is even. Edge order
 * and keys match networkx. Throws for an empty or disconnected graph.
 */
export function eulerize<N, E extends object>(g: MultiGraph<N, E>): MultiGraph<N, E> {
  if (g.numberOfNodes() === 0) throw new GraphError('Cannot Eulerize null graph');
  if (!isConnected(g)) throw new GraphError('G is not connected');
  const odd = g.nodes().filter((n) => g.degree(n) % 2 === 1);
  const h = MultiGraph.fromGraph(g);
  if (odd.length === 0) return h;

  // All shortest paths between pairs of odd nodes: combinations(odd, 2), source first.
  const pairs: [N, N, N[]][] = [];
  for (let i = 0; i < odd.length; i++) {
    for (let j = i + 1; j < odd.length; j++) {
      pairs.push([odd[i]!, odd[j]!, bidirectionalShortestPath(h, odd[i]!, odd[j]!)]);
    }
  }
  // len(G) + 1 bounds the length of any path; "bound - len(P)" is the weight in the matching graph.
  const bound = h.numberOfNodes() + 1;
  const gp = new SimpleWeightedGraph<N, { weight?: number; path?: N[] }>(h.keyOf);
  for (const [first, second, path] of pairs) {
    // networkx adds the edge as (second, first), which fixes Gp's node order.
    if (h.keyOf(first) !== h.keyOf(second)) {
      gp.addEdge(second, first, { weight: bound - path.length, path });
    }
  }
  // Duplicate each edge along each matched path.
  for (const [m, n] of maxWeightMatching(gp)) {
    const path = gp.edgeData(m, n).path!;
    for (let i = 0; i + 1 < path.length; i++) h.addEdge(path[i]!, path[i + 1]!);
  }
  return h;
}
