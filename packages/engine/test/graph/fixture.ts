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
