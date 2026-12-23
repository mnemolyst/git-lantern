import { type HierarchyCircularNode, type HierarchyRectangularNode, hierarchy, pack, treemap } from "d3-hierarchy";
import type { Of } from "./view.ts";

type Item = Of<"tree">["items"][number];
export interface TreeNode { id: string; name: string; label: string; children?: TreeNode[]; item?: Item }

/** Nest items by path. Chains of single folders are folded into one, like `a/b/c`. */
export function nest(items: Item[]): TreeNode {
  const root: TreeNode = { id: "repo", name: "", label: "", children: [] };
  const dirs = new Map<string, TreeNode>([["", root]]);
  for (const item of items) {
    if (!(item.size > 0)) continue;
    let parent = root, key = "";
    item.path.forEach((part, i) => {
      key = key ? `${key}/${part}` : part;
      let d = dirs.get(key);
      if (!d) {
        const file = item.id.includes(":") && i === item.path.length - 1;
        d = { id: file ? item.id.split(":")[0] : `d:${key}`, name: part, label: key, children: [] };
        dirs.set(key, d);
        parent.children!.push(d);
      }
      parent = d;
    });
    parent.children!.push({ id: item.id, name: item.name, label: item.label, item });
  }
  const fold = (n: TreeNode): TreeNode => {
    while (n.children?.length === 1 && n.children[0].children) { const c = n.children[0]; n = { ...c, name: n.name ? `${n.name}/${c.name}` : c.name }; }
    if (n.children) n.children = n.children.map(fold);
    return n;
  };
  return fold(root);
}

export function rects(root: TreeNode, w: number, h: number, header = 0): HierarchyRectangularNode<TreeNode> {
  const r = hierarchy(root).sum((d) => d.item?.size ?? 0).sort((a, b) => b.value! - a.value!);
  return treemap<TreeNode>().size([w, h]).paddingInner(2).paddingOuter(header ? 2 : 1)
    .paddingTop((n) => (header && n.depth > 0 && n.x1 - n.x0 > 40 && n.y1 - n.y0 > 34 ? header : header ? 2 : 1))(r);
}
export function circles(root: TreeNode, w: number, h: number): HierarchyCircularNode<TreeNode> {
  const r = hierarchy(root).sum((d) => d.item?.size ?? 0).sort((a, b) => b.value! - a.value!);
  return pack<TreeNode>().size([w, h]).padding((n) => (n.depth ? 2 : 4))(r);
}
