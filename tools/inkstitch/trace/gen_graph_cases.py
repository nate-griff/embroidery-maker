#!/usr/bin/env python3
"""Generate the networkx 3.6.1 fixtures under packages/engine/test/graph/fixtures/.

  (default)    paths.json: seeded random multigraphs (parallel edges, self-loops, float-tuple nodes
               including -0.0, some weighted) with the results our MultiGraph and path code must
               reproduce exactly.
  --matching   matching.json: max_weight_matching on seeded simple graphs with integer weights.
  --eulerize   eulerize.json: list(eulerize(G).edges(keys=True)) on seeded connected multigraphs,
               graphs built like a fill graph, and graphs that must raise.

Local use only; never run in CI or `npm test`. Refuses to run without --yes.
Usage: python3 -I gen_graph_cases.py --yes [--matching] [--eulerize]
"""
import json
import os
import random
import sys

import networkx as nx

FIXTURES = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "..", "..", "..", "packages", "engine", "test", "graph", "fixtures",
)
OUT = os.path.join(FIXTURES, "paths.json")
CASES = 30
PAIRS = 10


def make_node_pool(rng, n):
    """n distinct logical nodes; each is a (x, y) float pair, some with a zero coordinate."""
    pool = []
    seen = set()
    while len(pool) < n:
        x = rng.choice([0.0, 0.0, 1.5, 2.25, 3.0, 7.125, rng.uniform(-5, 5), float(rng.randint(-3, 3))])
        y = rng.choice([0.0, 0.0, 1.0, -2.5, 4.75, rng.uniform(-5, 5), float(rng.randint(-3, 3))])
        if (x, y) in seen:
            continue
        seen.add((x, y))
        pool.append((x, y))
    return pool


def variant(rng, node):
    """The same logical node, with each zero coordinate randomly written as 0.0 or -0.0."""
    x, y = node
    if x == 0.0:
        x = rng.choice([0.0, -0.0])
    if y == 0.0:
        y = rng.choice([0.0, -0.0])
    return (x, y)


def jn(node):
    return [node[0], node[1]]


def edge_rows(G):
    return [[jn(u), jn(v), k, dict(d)] for u, v, k, d in G.edges(keys=True, data=True)]


def adj_rows(H):
    """Per-node neighbour order, in node order: what bidirectional_shortest_path iterates."""
    return [[jn(n), [jn(m) for m in H.adj[n]]] for n in H]


def build_case(idx, rng):
    n = rng.randint(5, 60)
    pool = make_node_pool(rng, n)
    mode = idx % 3  # 0 unweighted, 1 float weights, 2 small integer weights (ties)
    G = nx.MultiGraph()
    nodes_added = []
    for node in pool:
        if rng.random() < 0.3:
            v = variant(rng, node)
            G.add_node(v)
            nodes_added.append(jn(v))
    ops = []
    n_edges = rng.randint(n // 2, n * 3)
    if idx % 5 == 4:  # sparse, likely disconnected
        n_edges = max(1, n // 4)
    for _ in range(n_edges):
        u = variant(rng, rng.choice(pool))
        v = u if rng.random() < 0.06 else variant(rng, rng.choice(pool))
        key = None
        r = rng.random()
        if r < 0.15:
            key = rng.choice(["x", "y", "travel", "outline"])
        elif r < 0.25:
            key = rng.randint(0, 3)
        data = {}
        if mode == 1 and rng.random() < 0.85:
            data["weight"] = round(rng.uniform(0.1, 10.0), 3)
        elif mode == 2 and rng.random() < 0.85:
            data["weight"] = rng.randint(1, 3)
        k = G.add_edge(u, v, key, **data)
        ops.append({"u": jn(u), "v": jn(v), "key": key, "data": data, "assigned": k})
    removals = []
    if idx % 4 == 1:
        existing = list(G.edges(keys=True))
        rng.shuffle(existing)
        for u, v, k in existing[: max(1, len(existing) // 5)]:
            G.remove_edge(u, v, k)
            removals.append({"u": jn(u), "v": jn(v), "key": k})
    ids = list(G.nodes)
    pairs = []
    for _ in range(PAIRS):
        s = variant(rng, rng.choice(ids))
        t = variant(rng, rng.choice(ids))
        try:
            up = [jn(p) for p in nx.shortest_path(G, s, t)]
        except nx.NetworkXNoPath:
            up = "NoPath"
        try:
            dist, path = nx.bidirectional_dijkstra(G, s, t, weight="weight")
            wp = {"dist": dist, "path": [jn(p) for p in path]}
        except nx.NetworkXNoPath:
            wp = "NoPath"
        pairs.append({"s": jn(s), "t": jn(t), "unweighted": up, "weighted": wp})
    case = {
        "name": f"case{idx:02d}",
        "mode": ["unweighted", "float", "integer"][mode],
        "isolated": nodes_added,
        "ops": ops,
        "removals": removals,
        "nodes": [jn(x) for x in G.nodes],
        "edges": edge_rows(G),
        "degree": [[jn(x), d] for x, d in G.degree()],
        "isConnected": nx.is_connected(G),
        "pairs": pairs,
        "adj": adj_rows(G),
        "copyEdges": edge_rows(G.copy()),
        "copyAdj": adj_rows(G.copy()),
        "fromGraphEdges": edge_rows(nx.MultiGraph(G)),
        "fromGraphAdj": adj_rows(nx.MultiGraph(G)),
    }
    return G, case


def write_fixture(name, cases):
    path = os.path.join(FIXTURES, name)
    os.makedirs(FIXTURES, exist_ok=True)
    with open(path, "w") as f:
        json.dump({"networkx": nx.__version__, "cases": cases}, f, separators=(",", ":"))
        f.write("\n")
    print(f"wrote {len(cases)} cases to {os.path.normpath(path)}")


def build_matching_case(idx, rng):
    """A simple graph on integer nodes with integer weights 1-20 (ties likely)."""
    n = rng.randint(2, 16)
    labels = list(range(n))
    rng.shuffle(labels)
    G = nx.Graph()
    nodes = []
    if idx % 4 == 3:  # isolated nodes first, so node order differs from edge order
        for v in labels[: rng.randint(1, 3)]:
            G.add_node(v)
            nodes.append(v)
    ops = []
    density = rng.choice([0.15, 0.3, 0.5, 0.8, 1.0])
    wmax = rng.choice([2, 4, 20, 20])
    for i in range(n):
        for j in range(i + 1, n):
            if rng.random() < density:
                u, v = labels[i], labels[j]
                if rng.random() < 0.5:
                    u, v = v, u
                w = rng.randint(1, wmax)
                G.add_edge(u, v, weight=w)
                ops.append([u, v, w])
    for _ in range(rng.randint(0, 3)):  # re-add an edge (weight updated in place) or a self-loop
        if ops and rng.random() < 0.6:
            u, v, _w = rng.choice(ops)
            w = rng.randint(1, wmax)
            G.add_edge(v, u, weight=w)
            ops.append([v, u, w])
        else:
            u = rng.choice(labels)
            w = rng.randint(1, wmax)
            G.add_edge(u, u, weight=w)
            ops.append([u, u, w])
    maxcard = idx % 3 == 2
    m = nx.max_weight_matching(G, maxcardinality=maxcard)
    pairs = sorted(sorted(e) for e in m)
    return {
        "name": f"match{idx:02d}",
        "maxCardinality": maxcard,
        "isolated": nodes,
        "ops": ops,
        "nodes": list(G.nodes),
        "matching": pairs,
    }


def gen_matching():
    rng = random.Random(20261202)
    cases = [build_matching_case(i, rng) for i in range(40)]
    write_fixture("matching.json", cases)


def euler_rows(G):
    return [[jn(u), jn(v), k] for u, v, k in G.edges(keys=True)]


def euler_case(name, ops, isolated=()):
    """Replay ops (u, v, key) into a MultiGraph, record eulerize's result or its error."""
    G = nx.MultiGraph()
    for v in isolated:
        G.add_node(v)
    assigned = []
    for u, v, key in ops:
        assigned.append(G.add_edge(u, v, key))
    case = {
        "name": name,
        "isolated": [jn(v) for v in isolated],
        "ops": [{"u": jn(u), "v": jn(v), "key": key} for u, v, key in ops],
        "nodes": [jn(x) for x in G.nodes],
        "odd": [jn(n) for n, d in G.degree() if d % 2 == 1],
    }
    try:
        H = nx.eulerize(G)
        case["result"] = {
            "nodes": [jn(x) for x in H.nodes],
            "edges": euler_rows(H),
            "isEulerian": nx.is_eulerian(H),
        }
    except (nx.NetworkXError, nx.NetworkXPointlessConcept):
        case["result"] = "error"
    case["isEulerianInput"] = nx.is_eulerian(G) if len(G) and nx.is_connected(G) else False
    return case


def random_connected_ops(rng, idx):
    n = rng.randint(3, 40)
    pool = make_node_pool(rng, n)
    order = pool[:]
    rng.shuffle(order)
    ops = []
    for i in range(1, n):  # random spanning tree keeps it connected
        u = variant(rng, order[i])
        v = variant(rng, order[rng.randint(0, i - 1)])
        ops.append((u, v, None))
    for _ in range(rng.randint(0, n * 2)):
        u = variant(rng, rng.choice(pool))
        v = u if rng.random() < 0.08 else variant(rng, rng.choice(pool))
        key = None
        r = rng.random()
        if r < 0.15:
            key = rng.choice(["segment", "outline", "travel"])
        elif r < 0.2:
            key = rng.randint(0, 3)
        ops.append((u, v, key))
    rng.shuffle(ops)
    return ops


def fill_like_ops(rng, rows, cols_per_row, variantcase):
    """A graph built like a fill graph: row segments plus outline edges joining the row ends."""
    ops = []
    pitch = 1.5
    ys = [round(r * pitch, 3) for r in range(rows)]
    xs_per_row = []
    for r in range(rows):
        xs = sorted(rng.sample([float(x) for x in range(0, 24)], cols_per_row[r % len(cols_per_row)]))
        xs_per_row.append(xs)
        for a, b in zip(xs[0::2], xs[1::2]):
            ops.append(((a, ys[r]), (b, ys[r]), "segment"))
    for r in range(rows - 1):  # outline edges between consecutive rows' end points, and along rows
        lo, hi = xs_per_row[r], xs_per_row[r + 1]
        ops.append(((lo[0], ys[r]), (hi[0], ys[r + 1]), "outline"))
        ops.append(((lo[-1], ys[r]), (hi[-1], ys[r + 1]), "outline"))
    for r in range(rows):
        xs = xs_per_row[r]
        for a, b in zip(xs[1::2], xs[2::2]):  # the gaps between segments of a row
            ops.append(((a, ys[r]), (b, ys[r]), "outline"))
    if variantcase:
        ops = [((u[0] * (-1.0 if u[0] == 0 else 1), u[1]), v, k) for u, v, k in ops]
    return ops


def gen_eulerize():
    rng = random.Random(20261203)
    cases = []
    # 20 random cases; euler14 comes out with no odd node, so 19 of them exercise the matching
    for i in range(20):
        cases.append(euler_case(f"euler{i:02d}", random_connected_ops(rng, i)))
    for i, (rows, cols) in enumerate([(4, [2, 4]), (6, [2, 2, 4]), (9, [4, 2, 2, 4])]):
        cases.append(euler_case(f"fill{i}", fill_like_ops(rng, rows, cols, i == 2)))
    # a cycle (already Eulerian), a single node with a loop, a path, two disconnected pieces
    cyc = [((float(i), 0.0), (float((i + 1) % 6), 0.0), None) for i in range(6)]
    cases.append(euler_case("cycle", cyc))
    cases.append(euler_case("loop", [((1.0, 1.0), (1.0, 1.0), None)]))
    cases.append(euler_case("path", [((float(i), 0.0), (float(i + 1), 0.0), None) for i in range(5)]))
    cases.append(euler_case("disconnected", [((0.0, 0.0), (1.0, 0.0), None), ((5.0, 0.0), (6.0, 0.0), None)]))
    cases.append(euler_case("isolated", [((0.0, 0.0), (1.0, 0.0), None)], isolated=[(9.0, 9.0)]))
    cases.append(euler_case("empty", []))
    write_fixture("eulerize.json", cases)


def main():
    args = sys.argv[1:]
    if "--yes" not in args:
        sys.exit("refusing to run without --yes (this rewrites a committed fixture)")
    assert nx.__version__ == "3.6.1", nx.__version__
    if "--matching" in args or "--eulerize" in args:
        if "--matching" in args:
            gen_matching()
        if "--eulerize" in args:
            gen_eulerize()
        return
    rng = random.Random(20261201)
    graphs = []
    cases = []
    for i in range(CASES):
        G, case = build_case(i, rng)
        graphs.append(G)
        cases.append(case)
    for i, case in enumerate(cases):
        H = nx.compose(graphs[i], graphs[(i + 1) % CASES])
        case["composeWith"] = cases[(i + 1) % CASES]["name"]
        case["composeNodes"] = [jn(x) for x in H.nodes]
        case["composeEdges"] = edge_rows(H)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        # compact, as the matching and eulerize fixtures (#35): indent=1 made 143k lines
        json.dump({"networkx": nx.__version__, "cases": cases}, f, separators=(",", ":"))
        f.write("\n")
    print(f"wrote {len(cases)} cases to {os.path.normpath(OUT)}")


if __name__ == "__main__":
    main()
