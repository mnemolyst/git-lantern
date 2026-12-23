import * as THREE from "three";
import { type Scale, css, scaleFor } from "../color.ts";
import { related, state } from "../state.ts";
import { type TreeNode, circles, nest, rects } from "./layout.ts";
import { label, sceneView } from "./scene.ts";
import { describe } from "./tree2d.ts";
import type { Env, Of } from "./view.ts";

const SIDE = 100, STEP = 1.2, TALL = 45;

/** The codebase as a city: ground area is size, height is a second metric. Folders are terraces. */
export function tree3d(stage: HTMLElement, env: Env) {
  let data: Of<"tree">, scale: Scale, blocks: THREE.InstancedMesh, leaves: { n: TreeNode; value: number }[] = [];
  const paint = () => {
    const c = new THREE.Color(), dim = new THREE.Color(css("empty"));
    leaves.forEach(({ n }, i) => {
      c.set(scale.of(n.item!.color));
      if (!related(n.id, n.label)) c.lerp(dim, 0.85);
      else if (state.selected?.id === n.id) c.offsetHSL(0, 0.1, 0.1);
      blocks.setColorAt(i, c);
    });
    if (blocks?.instanceColor) blocks.instanceColor.needsUpdate = true;
  };
  return sceneView<Of<"tree">>(stage, env, {
    build(d, world) {
      data = d;
      scale = scaleFor(d.color, d.items.map((i) => i.color));
      env.legend(scale.legend);
      const root = nest(d.items), round = d.layout === "bubble";
      const placed = round
        ? circles(root, SIDE, SIDE).descendants().map((n) => ({ n, x: n.x, z: n.y, w: n.r * 2, d: n.r * 2 }))
        : rects(root, SIDE, SIDE).descendants().map((n) => ({ n, x: (n.x0 + n.x1) / 2, z: (n.y0 + n.y1) / 2, w: n.x1 - n.x0, d: n.y1 - n.y0 }));
      const shape = () => (round ? new THREE.CylinderGeometry(0.5, 0.5, 1, 28) : new THREE.BoxGeometry(1, 1, 1));
      const m = new THREE.Matrix4(), q = new THREE.Quaternion();
      const put = (mesh: THREE.InstancedMesh, i: number, p: (typeof placed)[number], y: number, h: number) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, y + h / 2, p.z), q, new THREE.Vector3(Math.max(0.05, p.w), h, Math.max(0.05, p.d))));
      const plates = placed.filter((p) => !p.n.data.item), tops = placed.filter((p) => p.n.data.item && p.w > 0);
      const ground = new THREE.InstancedMesh(shape(), new THREE.MeshLambertMaterial(), plates.length);
      const a = new THREE.Color(css("bg")), b = new THREE.Color(css("line"));
      plates.forEach((p, i) => { put(ground, i, p, p.n.depth * STEP, STEP); ground.setColorAt(i, p.n.depth % 2 ? b : a); });
      const most = Math.max(1, ...d.items.map((i) => i.height ?? 0));
      const high = (n: TreeNode) => 0.4 + TALL * Math.sqrt(Math.max(0, n.item!.height ?? 0) / most);
      leaves = tops.map((p) => ({ n: p.n.data, value: p.n.value! }));
      blocks = new THREE.InstancedMesh(shape(), new THREE.MeshLambertMaterial(), tops.length);
      tops.forEach((p, i) => put(blocks, i, p, p.n.depth * STEP, high(p.n.data)));
      paint();
      world.add(ground, blocks);
      // Name the tallest few; anything more turns into a thicket.
      for (const p of [...tops].sort((x, y) => high(y.n.data) - high(x.n.data)).slice(0, 7)) {
        const s = label(p.n.data.name, 11, undefined, [0.5, 0]);
        s.position.set(p.x, p.n.depth * STEP + high(p.n.data) + 0.6, p.z);
        world.add(s);
      }
      ground.userData.at = (i: number) => ({ n: plates[i].n.data, value: plates[i].n.value! });
      blocks.userData.at = (i: number) => leaves[i];
      return { center: new THREE.Vector3(SIDE / 2, 12, SIDE / 2), radius: SIDE * 0.6 };
    },
    pick(h) { const t = h.object.userData.at?.(h.instanceId!); return t && t.n.id !== "repo" ? describe(data, t.n, t.value) : null; },
    select: paint,
  });
}
