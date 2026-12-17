/** A node of the scene graph: Babylon nodes, bones and test doubles fit this. */
export type GraphNode = {
  parent: GraphNode | null;
  getChildren(): GraphNode[];
};

/** The node a bone moves, if the target is a bone linked to a transform node. */
const resolve = (target: GraphNode): GraphNode => {
  const linked = (target as { getTransformNode?: () => GraphNode | null }).getTransformNode?.();
  return linked ?? target;
};

/** The topmost ancestor of `node` (or `node` itself). */
function topmost(node: GraphNode): GraphNode {
  let current = node;
  while (current.parent) current = current.parent;
  return current;
}

/**
 * The part of the model that `node` belongs to: a child of the model's root. Wrapper nodes with a
 * single child (e.g. `__root__` → `Sketchfab_model`) count as part of the root, so the parts are
 * the children of the first node from the top that has several children. A chain without such a
 * node is one part: its topmost node.
 */
export function partOf(node: GraphNode): GraphNode {
  const start = resolve(node);
  const path: GraphNode[] = [];
  for (let current: GraphNode | null = start; current; current = current.parent) {
    path.unshift(current);
  }
  // path[0] is the topmost node; find the first node with several children
  for (let i = 0; i < path.length - 1; i++) {
    if (path[i].getChildren().length > 1) return path[i + 1];
  }
  return topmost(start);
}

/** Whether `node` is `ancestor` or lies below it. */
export function isWithin(node: GraphNode, ancestor: GraphNode): boolean {
  for (let current: GraphNode | null = resolve(node); current; current = current.parent) {
    if (current === ancestor) return true;
  }
  return false;
}

/**
 * Whether an animation with these targets moves something in `part`. `alsoMoved` holds nodes that
 * count as part of it although they lie elsewhere, e.g. the joints of a skeleton that deforms a
 * mesh of the part (glTF puts a skinned mesh beside its skeleton).
 */
export function movesPart(
  targets: readonly GraphNode[],
  part: GraphNode,
  alsoMoved: ReadonlySet<GraphNode> = new Set(),
): boolean {
  return targets.some(
    target => target && (isWithin(target, part) || alsoMoved.has(resolve(target))),
  );
}
