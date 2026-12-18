import {
  type DiagramDirection,
  type DiagramDocument,
  type DiagramSpacing,
  type DiagramEdge,
  type DiagramNode,
  type NodeColor,
  type NodeKind,
  summarizeDiagram,
} from "./types.ts";

/** Canonical block size per shape; auto-layout re-normalizes to these. */
export const NODE_SIZES: Record<NodeKind, { width: number; height: number }> = {
  process: { width: 184, height: 64 },
  decision: { width: 184, height: 92 },
  terminal: { width: 160, height: 56 },
  note: { width: 200, height: 72 },
};

/** One wrapped text line in an auto-height block. */
export const AUTO_LINE_HEIGHT = 18;
/** Tallest a block may grow before the editor scrolls instead. */
export const MAX_AUTO_HEIGHT = 420;
/** Extra room reserved under the text for the linked note/diagram badge. */
export const LINK_BADGE_EXTRA_HEIGHT = 24;

const BASE_PADDING: Record<NodeKind, number> = {
  process: 24,
  terminal: 20,
  note: 26,
  decision: 34,
};
const AVG_CHAR_WIDTH = 7.2;
const MIN_CHARS_PER_LINE = 10;

/** Usable text width inside a block, in px. */
function textAreaWidth(kind: NodeKind, width: number): number {
  return kind === "decision" ? 0.62 * width - 24 : width - 28;
}

/** Greedy word wrap; a word longer than the line simply overflows one line. */
function wrappedLineCount(line: string, charsPerLine: number): number {
  const trimmed = line.trim();
  if (trimmed === "") return 1;
  let lines = 1;
  let used = 0;
  for (const word of trimmed.split(/\s+/u)) {
    const length = word.length;
    if (length > charsPerLine) {
      if (used > 0) lines += 1;
      lines += Math.ceil(length / charsPerLine) - 1;
      used = length % charsPerLine || charsPerLine;
      continue;
    }
    if (used === 0) {
      used = length;
      continue;
    }
    if (used + 1 + length <= charsPerLine) {
      used += 1 + length;
      continue;
    }
    lines += 1;
    used = length;
  }
  return lines;
}

/**
 * Height a block needs for its text: the canonical height for one or two short
 * lines (so old documents and layouts are untouched), growing downward for
 * long or multiline text, and one badge taller when a `.md`/diagram is linked.
 */
export function computeNodeHeight(
  kind: NodeKind,
  text: string,
  width: number = NODE_SIZES[kind].width,
  hasLinkBadge = false,
): number {
  const charsPerLine = Math.max(
    MIN_CHARS_PER_LINE,
    Math.floor(textAreaWidth(kind, width) / AVG_CHAR_WIDTH),
  );
  const lines = text
    .split("\n")
    .reduce((sum, line) => sum + wrappedLineCount(line, charsPerLine), 0);
  const wanted =
    BASE_PADDING[kind] +
    lines * AUTO_LINE_HEIGHT +
    (hasLinkBadge ? LINK_BADGE_EXTRA_HEIGHT : 0);
  return Math.max(
    NODE_SIZES[kind].height,
    Math.min(MAX_AUTO_HEIGHT, Math.ceil(wanted)),
  );
}

/** Horizontal gap between parallel siblings. */
export const GAP_X = 56;
/** Vertical gap between a parent and its children / between layers. */
export const GAP_Y = 72;

export interface SpacingGaps {
  gapX: number;
  gapY: number;
}

/**
 * Gap presets. `normal` keeps the historical 56×72 so existing documents lay
 * out exactly as before, `compact` ≈ halves it while still fitting arrowheads
 * and the `+` badge, `relaxed` roughly 1.5×.
 */
export const SPACING_GAPS: Record<DiagramSpacing, SpacingGaps> = {
  compact: { gapX: 28, gapY: 36 },
  normal: { gapX: GAP_X, gapY: GAP_Y },
  relaxed: { gapX: 84, gapY: 104 },
};

/** Gaps for a stored spacing, tolerant of documents saved before the field. */
export function gapsFor(spacing?: DiagramSpacing): SpacingGaps {
  return SPACING_GAPS[spacing ?? "normal"];
}

/** Drag snapping step when Alt is not held. */
export const GRID_SIZE = 12;

/** Document-level limits, mirroring the Zod schema in `types.ts`. */
export const MAX_NODES = 2_000;
export const MAX_EDGES = 4_000;
/** Coordinate clamp, mirroring `diagramNodeSchema`. */
export const MAX_COORD = 1_000_000;

/** Keeps an edit inside the schema range instead of producing an unsavable doc. */
function clampCoord(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(MAX_COORD, Math.max(-MAX_COORD, value));
}

const MAX_PLACEMENT_TRIES = 40;

export interface NodeRef {
  node: DiagramNode;
  edge: DiagramEdge;
}

// Collision-resistant and dependency-free: the app bundle must not import
// node:crypto, and ids only need to be unique inside one diagram document.
function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/** Fresh unique id for a new or imported document. */
export function newDiagramId(): string {
  return newId("diag");
}

function cloneDocument(doc: DiagramDocument): DiagramDocument {
  return {
    ...doc,
    nodes: doc.nodes.map((node) => ({ ...node })),
    edges: doc.edges.map((edge) => ({ ...edge })),
  };
}

function touch(doc: DiagramDocument): DiagramDocument {
  return { ...doc, updatedAt: Date.now() };
}

function dimensionsFor(kind: NodeKind): { width: number; height: number } {
  return NODE_SIZES[kind];
}

export function findNode(
  doc: DiagramDocument,
  nodeId: string,
): DiagramNode | undefined {
  return doc.nodes.find((node) => node.id === nodeId);
}

/** Children of `nodeId` in edge order, each with the edge that reaches it. */
export function childrenOf(doc: DiagramDocument, nodeId: string): NodeRef[] {
  const refs: NodeRef[] = [];
  for (const edge of doc.edges) {
    if (edge.from !== nodeId) continue;
    const node = findNode(doc, edge.to);
    if (node !== undefined) refs.push({ node, edge });
  }
  return refs;
}

export function createDefaultDiagram(
  title = "Новая диаграмма",
  id: string = newId("diag"),
): DiagramDocument {
  const now = Date.now();
  const rootSize = dimensionsFor("terminal");
  return {
    id,
    title,
    direction: "TB",
    nodes: [
      {
        id: newId("node"),
        text: "Старт",
        kind: "terminal",
        color: "green",
        x: 0,
        y: 0,
        width: rootSize.width,
        height: rootSize.height,
        manualPosition: false,
        linkedTarget: null,
      },
    ],
    edges: [],
    folderId: null,
    notes: "",
    spacing: "normal",
    createdAt: now,
    updatedAt: now,
  };
}

function rectsOverlap(a: DiagramNode, b: DiagramNode): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/**
 * Shifts every auto-positioned descendant of `nodeId` by the same delta, so a
 * subtree keeps its shape when its parent is re-centered. Manually placed
 * blocks (and their subtrees) stay where the person put them. `shifted` is
 * shared across the whole sibling group: a merge node reachable from two
 * branches moves once, and a cycle back to the parent never re-shifts it.
 */
function shiftAutoSubtree(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  nodeId: string,
  dx: number,
  dy: number,
  shifted: Set<string>,
): void {
  if (dx === 0 && dy === 0) return;
  const queue = edges.filter((e) => e.from === nodeId).map((e) => e.to);
  while (queue.length > 0) {
    const id = queue.shift() as string;
    if (shifted.has(id)) continue;
    shifted.add(id);
    const node = nodes.find((candidate) => candidate.id === id);
    if (node === undefined || node.manualPosition) continue;
    node.x += dx;
    node.y += dy;
    for (const edge of edges) {
      if (edge.from === id) queue.push(edge.to);
    }
  }
}

interface Span {
  width: number;
  height: number;
}

function groupSpan(
  nodes: DiagramNode[],
  direction: DiagramDirection,
  gaps: SpacingGaps,
): Span {
  if (nodes.length === 0) return { width: 0, height: 0 };
  if (direction === "TB") {
    return {
      width:
        nodes.reduce((sum, node) => sum + node.width, 0) +
        gaps.gapX * (nodes.length - 1),
      height: Math.max(...nodes.map((node) => node.height)),
    };
  }
  return {
    width: Math.max(...nodes.map((node) => node.width)),
    height:
      nodes.reduce((sum, node) => sum + node.height, 0) +
      gaps.gapY * (nodes.length - 1),
  };
}

/**
 * Where the n-th sibling of a group starts, measured from the parent center on
 * the cross axis. Siblings are centered symmetrically around that center.
 */
function siblingOffsets(
  nodes: DiagramNode[],
  direction: DiagramDirection,
  gaps: SpacingGaps,
): Array<{ x: number; y: number }> {
  const span = groupSpan(nodes, direction, gaps);
  if (direction === "TB") {
    let cursor = -span.width / 2;
    return nodes.map((node) => {
      const x = cursor;
      cursor += node.width + gaps.gapX;
      return { x, y: 0 };
    });
  }
  let cursor = -span.height / 2;
  return nodes.map((node) => {
    const y = cursor;
    cursor += node.height + gaps.gapY;
    return { x: 0, y };
  });
}

/**
 * Places a node below (TB) or right (LR) of the parent, aligned on the parent's
 * center axis, then nudges it along the flow axis until it no longer overlaps a
 * block the person positioned manually.
 */
function placeOnAxis(
  parent: DiagramNode,
  child: DiagramNode,
  direction: DiagramDirection,
  gaps: SpacingGaps,
): void {
  if (direction === "TB") {
    child.x = parent.x + parent.width / 2 - child.width / 2;
    child.y = parent.y + parent.height + gaps.gapY;
  } else {
    child.x = parent.x + parent.width + gaps.gapX;
    child.y = parent.y + parent.height / 2 - child.height / 2;
  }
}

function avoidCollisions(
  nodes: DiagramNode[],
  placed: DiagramNode,
  direction: DiagramDirection,
  gaps: SpacingGaps,
): void {
  for (let attempt = 0; attempt < MAX_PLACEMENT_TRIES; attempt += 1) {
    const hit = nodes.find(
      (node) => node.id !== placed.id && rectsOverlap(placed, node),
    );
    if (hit === undefined) return;
    if (direction === "TB") {
      placed.y = hit.y + hit.height + gaps.gapY;
    } else {
      placed.x = hit.x + hit.width + gaps.gapX;
    }
  }
}

export interface AddChildOptions {
  text?: string;
  kind?: NodeKind;
  color?: NodeColor;
}

export interface AddChildResult {
  doc: DiagramDocument;
  nodeId: string;
  edgeId: string;
}

/**
 * Adds a child block under (TB) or right of (LR) the parent.
 *
 * The first child lands on the parent's center axis. Every later child makes
 * the whole auto-positioned sibling group re-center symmetrically, so clicking
 * `+` three times produces three evenly spaced parallel branches. Existing
 * subtrees travel with their parent; manually moved blocks never move.
 */
export function addChildNode(
  doc: DiagramDocument,
  parentId: string,
  opts: AddChildOptions = {},
): AddChildResult | null {
  const parent = findNode(doc, parentId);
  if (parent === undefined) return null;

  const direction = doc.direction;
  const gaps = gapsFor(doc.spacing);
  const next = cloneDocument(doc);
  const nextParent = findNode(next, parentId) as DiagramNode;
  const kind = opts.kind ?? "process";
  const size = dimensionsFor(kind);

  const siblings = childrenOf(next, parentId);
  const autoSiblings = siblings
    .filter((ref) => !ref.node.manualPosition)
    .map((ref) => ref.node);

  const child: DiagramNode = {
    id: newId("node"),
    text: opts.text ?? "Новый блок",
    kind,
    color: opts.color ?? "default",
    x: 0,
    y: 0,
    width: size.width,
    height: computeNodeHeight(kind, opts.text ?? "Новый блок", size.width, false),
    manualPosition: false,
    linkedTarget: null,
  };

  if (siblings.length === 0) {
    placeOnAxis(nextParent, child, direction, gaps);
  } else {
    const group = [...autoSiblings, child];
    const offsets = siblingOffsets(group, direction, gaps);
    // Seed every sibling and the parent itself so no subtree shift can move
    // them a second time (shared joins) or shift the parent mid-layout (cycle).
    const shifted = new Set<string>([parentId, ...group.map((node) => node.id)]);
    group.forEach((node, index) => {
      const offset = offsets[index] as { x: number; y: number };
      const targetX =
        direction === "TB"
          ? nextParent.x + nextParent.width / 2 + offset.x
          : nextParent.x + nextParent.width + gaps.gapX;
      const targetY =
        direction === "TB"
          ? nextParent.y + nextParent.height + gaps.gapY
          : nextParent.y + nextParent.height / 2 + offset.y;
      if (node.id === child.id) {
        node.x = targetX;
        node.y = targetY;
        return;
      }
      shiftAutoSubtree(
        next.nodes,
        next.edges,
        node.id,
        targetX - node.x,
        targetY - node.y,
        shifted,
      );
      node.x = targetX;
      node.y = targetY;
    });
  }

  avoidCollisions(next.nodes, child, direction, gaps);

  const edge: DiagramEdge = {
    id: newId("edge"),
    from: parentId,
    to: child.id,
    label: null,
  };
  next.nodes.push(child);
  next.edges.push(edge);

  return { doc: touch(next), nodeId: child.id, edgeId: edge.id };
}

export interface AddFreeNodeOptions {
  x?: number;
  y?: number;
  text?: string;
  kind?: NodeKind;
  color?: NodeColor;
}

export function addFreeNode(
  doc: DiagramDocument,
  opts: AddFreeNodeOptions = {},
): { doc: DiagramDocument; nodeId: string } {
  const next = cloneDocument(doc);
  const kind = opts.kind ?? "process";
  const size = dimensionsFor(kind);
  const bounds = documentBounds(next);
  const gaps = gapsFor(doc.spacing);
  const node: DiagramNode = {
    id: newId("node"),
    text: opts.text ?? "Новый блок",
    kind,
    color: opts.color ?? "default",
    x: opts.x ?? bounds.minX,
    y: opts.y ?? bounds.maxY + gaps.gapY,
    width: size.width,
    height: computeNodeHeight(
      kind,
      opts.text ?? "Новый блок",
      size.width,
      false,
    ),
    manualPosition: true,
    linkedTarget: null,
  };
  next.nodes.push(node);
  return { doc: touch(next), nodeId: node.id };
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export function documentBounds(doc: DiagramDocument): Bounds {
  if (doc.nodes.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  const minX = Math.min(...doc.nodes.map((node) => node.x));
  const minY = Math.min(...doc.nodes.map((node) => node.y));
  const maxX = Math.max(...doc.nodes.map((node) => node.x + node.width));
  const maxY = Math.max(...doc.nodes.map((node) => node.y + node.height));
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

/** Links two blocks; rejects self-loops, duplicates, and unknown ids. */
export function connectNodes(
  doc: DiagramDocument,
  fromId: string,
  toId: string,
  label: string | null = null,
): { doc: DiagramDocument; edgeId: string | null } {
  if (fromId === toId) return { doc, edgeId: null };
  if (findNode(doc, fromId) === undefined) return { doc, edgeId: null };
  if (findNode(doc, toId) === undefined) return { doc, edgeId: null };
  const duplicate = doc.edges.some(
    (edge) => edge.from === fromId && edge.to === toId,
  );
  if (duplicate) return { doc, edgeId: null };

  const next = cloneDocument(doc);
  const edge: DiagramEdge = { id: newId("edge"), from: fromId, to: toId, label };
  next.edges.push(edge);
  return { doc: touch(next), edgeId: edge.id };
}

export function moveNode(
  doc: DiagramDocument,
  nodeId: string,
  x: number,
  y: number,
  snap = true,
): DiagramDocument {
  const node = findNode(doc, nodeId);
  if (node === undefined) return doc;
  const next = cloneDocument(doc);
  const target = findNode(next, nodeId) as DiagramNode;
  target.x = snap ? Math.round(x / GRID_SIZE) * GRID_SIZE : x;
  target.y = snap ? Math.round(y / GRID_SIZE) * GRID_SIZE : y;
  target.manualPosition = true;
  return touch(next);
}

export type NodePatch = Partial<Omit<DiagramNode, "id">>;

export function updateNode(
  doc: DiagramDocument,
  nodeId: string,
  patch: NodePatch,
): DiagramDocument {
  if (findNode(doc, nodeId) === undefined) return doc;
  const next = cloneDocument(doc);
  const node = findNode(next, nodeId) as DiagramNode;
  const centerX = node.x + node.width / 2;
  const centerY = node.y + node.height / 2;
  const kindChanged =
    patch.kind !== undefined && patch.kind !== node.kind;
  // Text, shape or an attachment can all change the needed height.
  const autoHeight =
    patch.height === undefined &&
    (patch.text !== undefined ||
      patch.kind !== undefined ||
      patch.linkedTarget !== undefined);
  let resized = false;
  if (kindChanged) {
    const size = dimensionsFor(patch.kind as NodeKind);
    node.kind = patch.kind as NodeKind;
    node.width = size.width;
    node.height = size.height;
    resized = true;
  }
  if (patch.width !== undefined && patch.width !== node.width) {
    node.width = patch.width;
    resized = true;
  }
  if (patch.text !== undefined) node.text = patch.text;
  if (patch.color !== undefined) node.color = patch.color;
  if (patch.linkedTarget !== undefined) node.linkedTarget = patch.linkedTarget;
  if (patch.height !== undefined && patch.height !== node.height) {
    node.height = patch.height;
    resized = true;
  } else if (autoHeight) {
    const wanted = computeNodeHeight(
      node.kind,
      node.text,
      node.width,
      Boolean(node.linkedTarget),
    );
    if (wanted !== node.height) {
      node.height = wanted;
      resized = true;
    }
  }
  if (resized && patch.x === undefined && patch.y === undefined) {
    if (kindChanged && patch.text === undefined && patch.linkedTarget === undefined) {
      // A shape change grows around the same visual center, not the corner.
      node.x = centerX - node.width / 2;
      node.y = centerY - node.height / 2;
    }
    // A taller block keeps its top edge: text grows downward while typing.
  }
  if (patch.x !== undefined) node.x = patch.x;
  if (patch.y !== undefined) node.y = patch.y;
  if (patch.manualPosition !== undefined) {
    node.manualPosition = patch.manualPosition;
  }
  return touch(next);
}

export function updateEdge(
  doc: DiagramDocument,
  edgeId: string,
  patch: { label?: string | null },
): DiagramDocument {
  if (!doc.edges.some((edge) => edge.id === edgeId)) return doc;
  const next = cloneDocument(doc);
  const edge = next.edges.find((candidate) => candidate.id === edgeId);
  if (edge === undefined) return doc;
  if (patch.label !== undefined) edge.label = patch.label;
  return touch(next);
}

export function deleteNode(
  doc: DiagramDocument,
  nodeId: string,
): DiagramDocument {
  return deleteNodes(doc, [nodeId]);
}

export interface NodeMove {
  id: string;
  x: number;
  y: number;
}

/** Moves several blocks in one immutable update (a single Undo step). */
export function moveNodes(
  doc: DiagramDocument,
  moves: ReadonlyArray<NodeMove>,
  snap = true,
): DiagramDocument {
  if (moves.length === 0) return doc;
  const next = cloneDocument(doc);
  const byId = new Map(next.nodes.map((node) => [node.id, node]));
  let changed = false;
  for (const move of moves) {
    const node = byId.get(move.id);
    if (node === undefined) continue;
    const x = clampCoord(
      snap ? Math.round(move.x / GRID_SIZE) * GRID_SIZE : move.x,
      node.x,
    );
    const y = clampCoord(
      snap ? Math.round(move.y / GRID_SIZE) * GRID_SIZE : move.y,
      node.y,
    );
    if (node.x === x && node.y === y && node.manualPosition) continue;
    node.x = x;
    node.y = y;
    node.manualPosition = true;
    changed = true;
  }
  return changed ? touch(next) : doc;
}

/** Bulk recolor or shape change for a multi-selection, in one Undo step. */
export function updateNodes(
  doc: DiagramDocument,
  nodeIds: readonly string[],
  patch: { color?: NodeColor; kind?: NodeKind },
): DiagramDocument {
  if (nodeIds.length === 0) return doc;
  if (patch.color === undefined && patch.kind === undefined) return doc;
  const wanted = new Set(nodeIds);
  const next = cloneDocument(doc);
  let changed = false;
  for (const node of next.nodes) {
    if (!wanted.has(node.id)) continue;
    if (patch.color !== undefined && node.color !== patch.color) {
      node.color = patch.color;
      changed = true;
    }
    if (patch.kind !== undefined && node.kind !== patch.kind) {
      const size = dimensionsFor(patch.kind);
      const centerX = node.x + node.width / 2;
      const centerY = node.y + node.height / 2;
      node.kind = patch.kind;
      node.width = size.width;
      node.height = computeNodeHeight(
        node.kind,
        node.text,
        node.width,
        Boolean(node.linkedTarget),
      );
      node.x = centerX - node.width / 2;
      node.y = centerY - node.height / 2;
      changed = true;
    }
  }
  return changed ? touch(next) : doc;
}

/** Removes every listed block plus every edge touching one of them. */
export function deleteNodes(
  doc: DiagramDocument,
  nodeIds: readonly string[],
): DiagramDocument {
  if (nodeIds.length === 0) return doc;
  const wanted = new Set(nodeIds);
  if (!doc.nodes.some((node) => wanted.has(node.id))) return doc;
  const next = cloneDocument(doc);
  next.nodes = next.nodes.filter((node) => !wanted.has(node.id));
  next.edges = next.edges.filter(
    (edge) => !wanted.has(edge.from) && !wanted.has(edge.to),
  );
  return touch(next);
}

interface CloneLimits {
  /** How many nodes may still be added to the document. */
  maxNodes: number;
  /** How many edges may still be added to the document. */
  maxEdges: number;
  /** Document id the clones land in: a diagram must never link to itself. */
  targetDiagramId: string;
}

/** Fresh clones of `nodes`, shifted by `offset`, with edges inside the set. */
function cloneSelection(
  nodes: ReadonlyArray<DiagramNode>,
  edges: ReadonlyArray<DiagramEdge>,
  offset: { dx: number; dy: number },
  limits: CloneLimits,
): { nodes: DiagramNode[]; edges: DiagramEdge[] } {
  const room = Math.max(0, Math.min(nodes.length, limits.maxNodes));
  const idMap = new Map<string, string>();
  const clonedNodes = nodes.slice(0, room).map((node) => {
    const id = newId("node");
    idMap.set(node.id, id);
    const linked = node.linkedTarget ?? null;
    return {
      ...node,
      id,
      x: clampCoord(node.x + offset.dx, node.x),
      y: clampCoord(node.y + offset.dy, node.y),
      manualPosition: true,
      // Cross-diagram paste must never create a diagram linking to itself.
      linkedTarget:
        linked !== null &&
        linked.kind === "diagram" &&
        linked.id === limits.targetDiagramId
          ? null
          : linked,
    };
  });
  const clonedEdges: DiagramEdge[] = [];
  const edgeRoom = Math.max(0, limits.maxEdges);
  for (const edge of edges) {
    if (clonedEdges.length >= edgeRoom) break;
    const from = idMap.get(edge.from);
    const to = idMap.get(edge.to);
    if (from === undefined || to === undefined) continue;
    clonedEdges.push({ ...edge, id: newId("edge"), from, to });
  }
  return { nodes: clonedNodes, edges: clonedEdges };
}

/**
 * Duplicates the selection in place: every block gets a fresh id and only
 * edges whose both ends are inside the selection are cloned, so external
 * branches stay attached to the originals.
 */
export function duplicateNodes(
  doc: DiagramDocument,
  nodeIds: readonly string[],
  offset: { dx: number; dy: number } = { dx: 36, dy: 36 },
): { doc: DiagramDocument; nodeIds: string[] } {
  const wanted = new Set(nodeIds);
  const sources = doc.nodes.filter((node) => wanted.has(node.id));
  if (sources.length === 0) return { doc, nodeIds: [] };
  const cloned = cloneSelection(sources, doc.edges, offset, {
    maxNodes: MAX_NODES - doc.nodes.length,
    maxEdges: MAX_EDGES - doc.edges.length,
    targetDiagramId: doc.id,
  });
  if (cloned.nodes.length === 0) return { doc, nodeIds: [] };
  const next = cloneDocument(doc);
  next.nodes.push(...cloned.nodes);
  next.edges.push(...cloned.edges);
  return { doc: touch(next), nodeIds: cloned.nodes.map((node) => node.id) };
}

/**
 * Pastes blocks copied from this or another diagram. Endpoints that are not
 * part of the clipboard are dropped, so nothing dangles.
 */
export function pasteClipboard(
  doc: DiagramDocument,
  clipboard: {
    nodes: ReadonlyArray<DiagramNode>;
    edges: ReadonlyArray<DiagramEdge>;
  },
  offset: { dx: number; dy: number } = { dx: 36, dy: 36 },
): { doc: DiagramDocument; nodeIds: string[] } {
  if (clipboard.nodes.length === 0) return { doc, nodeIds: [] };
  const cloned = cloneSelection(clipboard.nodes, clipboard.edges, offset, {
    maxNodes: MAX_NODES - doc.nodes.length,
    maxEdges: MAX_EDGES - doc.edges.length,
    targetDiagramId: doc.id,
  });
  if (cloned.nodes.length === 0) return { doc, nodeIds: [] };
  const next = cloneDocument(doc);
  next.nodes.push(...cloned.nodes);
  next.edges.push(...cloned.edges);
  return { doc: touch(next), nodeIds: cloned.nodes.map((node) => node.id) };
}

export function deleteEdge(
  doc: DiagramDocument,
  edgeId: string,
): DiagramDocument {
  if (!doc.edges.some((edge) => edge.id === edgeId)) return doc;
  const next = cloneDocument(doc);
  next.edges = next.edges.filter((edge) => edge.id !== edgeId);
  return touch(next);
}

export function duplicateNode(
  doc: DiagramDocument,
  nodeId: string,
): { doc: DiagramDocument; nodeId: string } | null {
  const source = findNode(doc, nodeId);
  if (source === undefined) return null;
  const next = cloneDocument(doc);
  const copy: DiagramNode = {
    ...source,
    id: newId("node"),
    text: source.text === "" ? "Копия" : `${source.text} — копия`,
    x: source.x + GRID_SIZE * 2,
    y: source.y + GRID_SIZE * 2,
    manualPosition: true,
  };
  next.nodes.push(copy);
  return { doc: touch(next), nodeId: copy.id };
}

/** Directed adjacency plus indegree, tolerant of dangling edge endpoints. */
function adjacency(doc: DiagramDocument): {
  children: Map<string, string[]>;
  indegree: Map<string, number>;
} {
  const children = new Map<string, string[]>();
  const indegree = new Map<string, number>();
  for (const node of doc.nodes) {
    children.set(node.id, []);
    indegree.set(node.id, 0);
  }
  for (const edge of doc.edges) {
    if (!children.has(edge.from) || !indegree.has(edge.to)) continue;
    children.get(edge.from)?.push(edge.to);
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }
  return { children, indegree };
}

/**
 * Layered layout: one row (TB) or column (LR) per longest-path layer, centered
 * symmetrically. Layers come from a DFS topological order with back edges cut,
 * so a diamond keeps its join below both parents instead of above one of them;
 * cycles and disconnected components still produce a finite, deterministic
 * result.
 */
export function autoLayout(doc: DiagramDocument): DiagramDocument {
  const next = cloneDocument(doc);
  if (next.nodes.length === 0) return next;
  const gaps = gapsFor(next.spacing);
  const { children, indegree } = adjacency(next);

  // Canonical sizes first: groupSpan must measure the sizes layout will use.
  // Auto-height blocks keep their tall height so multiline text is never
  // crushed back down to the canonical single-line box.
  for (const node of next.nodes) {
    const size = dimensionsFor(node.kind);
    node.width = size.width;
    node.height = computeNodeHeight(
      node.kind,
      node.text,
      size.width,
      Boolean(node.linkedTarget),
    );
  }

  // Undirected components, in document order.
  const byId = new Map(next.nodes.map((node) => [node.id, node]));
  const neighbours = new Map<string, string[]>();
  for (const node of next.nodes) neighbours.set(node.id, []);
  for (const edge of next.edges) {
    neighbours.get(edge.from)?.push(edge.to);
    neighbours.get(edge.to)?.push(edge.from);
  }
  const components: DiagramNode[][] = [];
  const seen = new Set<string>();
  const order = new Map(next.nodes.map((node, index) => [node.id, index]));
  for (const node of next.nodes) {
    if (seen.has(node.id)) continue;
    const stack = [node.id];
    const component: DiagramNode[] = [];
    seen.add(node.id);
    while (stack.length > 0) {
      const id = stack.pop() as string;
      const current = byId.get(id);
      if (current !== undefined) component.push(current);
      for (const neighbour of neighbours.get(id) ?? []) {
        if (seen.has(neighbour)) continue;
        seen.add(neighbour);
        stack.push(neighbour);
      }
    }
    component.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    components.push(component);
  }

  // Longest path: reverse DFS postorder is a topological order once back edges
  // (cycles) are removed, so one relaxation pass per node is enough.
  const backEdges = new Set<string>();
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const postOrder: string[] = [];
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    visiting.add(id);
    for (const child of children.get(id) ?? []) {
      if (visiting.has(child)) {
        backEdges.add(`${id}->${child}`);
        continue;
      }
      visit(child);
    }
    visiting.delete(id);
    visited.add(id);
    postOrder.push(id);
  };
  // Roots first: a pure cycle must not let an arbitrary first node steal the
  // root layer from the actual start, and `nodes = [b, start, a]` must still
  // layer start -> a -> b.
  for (const node of next.nodes) {
    if ((indegree.get(node.id) ?? 0) === 0) visit(node.id);
  }
  for (const node of next.nodes) visit(node.id);

  const layerOf = new Map<string, number>(
    next.nodes.map((node) => [node.id, 0]),
  );
  for (const id of [...postOrder].reverse()) {
    const layer = layerOf.get(id) ?? 0;
    for (const child of children.get(id) ?? []) {
      if (backEdges.has(`${id}->${child}`)) continue;
      layerOf.set(child, Math.max(layerOf.get(child) ?? 0, layer + 1));
    }
  }

  const normalized = new Map<string, number>();
  for (const component of components) {
    const used = component
      .map((node) => layerOf.get(node.id) ?? 0)
      .sort((a, b) => a - b);
    const remap = new Map<number, number>();
    let cursor = 0;
    for (const layer of used) {
      if (!remap.has(layer)) {
        remap.set(layer, cursor);
        cursor += 1;
      }
    }
    for (const node of component) {
      normalized.set(node.id, remap.get(layerOf.get(node.id) ?? 0) ?? 0);
    }
  }

  const direction = next.direction;
  let cursor = 0;
  for (const component of components) {
    const layers = new Map<number, DiagramNode[]>();
    for (const node of component) {
      const layer = normalized.get(node.id) ?? 0;
      const bucket = layers.get(layer) ?? [];
      bucket.push(node);
      layers.set(layer, bucket);
    }
    const layerIndexes = [...layers.keys()].sort((a, b) => a - b);
    for (const bucket of layers.values()) {
      bucket.sort((a, b) => a.x - b.x || a.y - b.y || a.id.localeCompare(b.id));
    }

    if (direction === "TB") {
      const rows = layerIndexes.map(
        (layer) => layers.get(layer) as DiagramNode[],
      );
      const spans = rows.map((row) => groupSpan(row, "TB", gaps));
      const componentWidth = Math.max(...spans.map((span) => span.width), 0);
      let y = 0;
      rows.forEach((row, index) => {
        const span = spans[index] as Span;
        const rowStartX = cursor + (componentWidth - span.width) / 2;
        let x = rowStartX;
        for (const node of row) {
          node.x = x;
          node.y = y;
          node.manualPosition = false;
          x += node.width + gaps.gapX;
        }
        y += (span.height || 0) + gaps.gapY;
      });
      cursor += componentWidth + gaps.gapX * 2;
    } else {
      const columns = layerIndexes.map(
        (layer) => layers.get(layer) as DiagramNode[],
      );
      const spans = columns.map((column) => groupSpan(column, "LR", gaps));
      const componentHeight = Math.max(...spans.map((span) => span.height), 0);
      let x = 0;
      columns.forEach((column, index) => {
        const span = spans[index] as Span;
        const columnStartY = cursor + (componentHeight - span.height) / 2;
        let y = columnStartY;
        for (const node of column) {
          node.x = x;
          node.y = y;
          node.manualPosition = false;
          y += node.height + gaps.gapY;
        }
        x += (span.width || 0) + gaps.gapX;
      });
      cursor += componentHeight + gaps.gapY * 2;
    }
  }

  return touch(next);
}

/**
 * Changes block density and re-runs layout, so one click compresses (or
 * expands) the current diagram and a single `Undo` brings both back.
 */
export function setDiagramSpacing(
  doc: DiagramDocument,
  spacing: DiagramSpacing,
): DiagramDocument {
  if (doc.spacing === spacing) return doc;
  return autoLayout({ ...doc, spacing });
}

/**
 * Structural problems that would break React keys, layout, or export.
 * `diagrams_save` and JSON import both run this before accepting a document.
 */
export function diagramGraphIssues(doc: DiagramDocument): string[] {
  const issues: string[] = [];
  const nodeIds = new Set<string>();
  for (const node of doc.nodes) {
    if (nodeIds.has(node.id)) issues.push(`повторяющийся id блока: ${node.id}`);
    nodeIds.add(node.id);
  }
  const edgeIds = new Set<string>();
  const pairs = new Set<string>();
  for (const edge of doc.edges) {
    if (edgeIds.has(edge.id)) issues.push(`повторяющийся id связи: ${edge.id}`);
    edgeIds.add(edge.id);
    if (edge.from === edge.to) {
      issues.push(`связь блока с самим собой: ${edge.id}`);
    }
    const pair = `${edge.from}->${edge.to}`;
    if (pairs.has(pair)) issues.push(`повторяющаяся связь: ${pair}`);
    pairs.add(pair);
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      issues.push(`связь ссылается на отсутствующий блок: ${pair}`);
    }
  }
  return issues;
}

export function assertValidDiagramGraph(doc: DiagramDocument): void {
  const issues = diagramGraphIssues(doc);
  if (issues.length > 0) {
    throw new Error(`Некорректная диаграмма: ${issues[0]}`);
  }
}

export { summarizeDiagram };
