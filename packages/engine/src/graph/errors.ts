// Ported from networkx 3.6.1 networkx/exception.py (BSD-3-Clause)
// Copyright (C) 2004-2025, NetworkX Developers
// Aric Hagberg <hagberg@lanl.gov>, Dan Schult <dschult@colgate.edu>, Pieter Swart <swart@lanl.gov>
//
// Typed graph errors (#32), so a caller can tell a graph failure from any other: networkx's
// exception tree, flattened to the cases the port raises.

/** networkx `NetworkXException` and `NetworkXError`: a missing node or edge, a bad graph. */
export class GraphError extends Error {
  override name = 'GraphError';
}

/** networkx `NetworkXPointlessConcept`: a question with no answer for the null graph. */
export class PointlessConceptError extends GraphError {
  override name = 'PointlessConceptError';
}

/** networkx `NetworkXNoPath`. */
export class NoPathError extends GraphError {
  override name = 'NoPathError';
}

/** networkx `NodeNotFound`. */
export class NodeNotFoundError extends GraphError {
  override name = 'NodeNotFoundError';
}
