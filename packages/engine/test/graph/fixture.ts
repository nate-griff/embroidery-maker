import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type JNode = [number, number];
export type JEdge = [JNode, JNode, string | number, { weight?: number }];
export interface PathCase {
  name: string;
  isolated: JNode[];
  ops: {
    u: JNode;
    v: JNode;
    key: string | number | null;
    data: { weight?: number };
    assigned: string | number;
  }[];
  removals: { u: JNode; v: JNode; key: string | number }[];
  nodes: JNode[];
  edges: JEdge[];
  degree: [JNode, number][];
  isConnected: boolean;
  pairs: {
    s: JNode;
    t: JNode;
    unweighted: JNode[] | 'NoPath';
    weighted: { dist: number; path: JNode[] } | 'NoPath';
  }[];
  adj: [JNode, JNode[]][];
  copyEdges: JEdge[];
  copyAdj: [JNode, JNode[]][];
  fromGraphEdges: JEdge[];
  fromGraphAdj: [JNode, JNode[]][];
  composeWith: string;
  composeNodes: JNode[];
  composeEdges: JEdge[];
}

/** networkx 3.6.1 results written by tools/inkstitch/trace/gen_graph_cases.py. */
export const pathCases: PathCase[] = (
  JSON.parse(
    readFileSync(fileURLToPath(new URL('./fixtures/paths.json', import.meta.url)), 'utf8'),
  ) as { cases: PathCase[] }
).cases;

export interface MatchingCase {
  name: string;
  maxCardinality: boolean;
  isolated: number[];
  /** [u, v, weight] in insertion order; a repeated pair updates the weight in place. */
  ops: [number, number, number][];
  nodes: number[];
  /** Sorted list of sorted pairs. */
  matching: [number, number][];
}

/** networkx 3.6.1 `max_weight_matching` results (gen_graph_cases.py --matching). */
export const matchingCases: MatchingCase[] = (
  JSON.parse(
    readFileSync(fileURLToPath(new URL('./fixtures/matching.json', import.meta.url)), 'utf8'),
  ) as { cases: MatchingCase[] }
).cases;

export interface EulerizeCase {
  name: string;
  isolated: JNode[];
  ops: { u: JNode; v: JNode; key: string | number | null }[];
  nodes: JNode[];
  odd: JNode[];
  isEulerianInput: boolean;
  result:
    'error' | { nodes: JNode[]; edges: [JNode, JNode, string | number][]; isEulerian: boolean };
}

/** networkx 3.6.1 `eulerize` results (gen_graph_cases.py --eulerize). */
export const eulerizeCases: EulerizeCase[] = (
  JSON.parse(
    readFileSync(fileURLToPath(new URL('./fixtures/eulerize.json', import.meta.url)), 'utf8'),
  ) as { cases: EulerizeCase[] }
).cases;
