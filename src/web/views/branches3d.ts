import * as THREE from "three";
import { css } from "../color.ts";
import { type Branches, grow } from "./branches.ts";
import { label, sceneView } from "./scene.ts";
import type { Env } from "./view.ts";

const GOLDEN = Math.PI * (3 - Math.sqrt(5)), UP = new THREE.Vector3(0, 1, 0);

/** A tree that grows like a real one: branches spiral up their parent in the order they're written. */
export function branches3d(stage: HTMLElement, env: Env) {
  let d: Branches, T: ReturnType<typeof grow>, wood: THREE.InstancedMesh, tips: THREE.InstancedMesh, tipOf: number[] = [];
  const paint = () => {
    const c = new THREE.Color(), off = new THREE.Color(css("empty")), color = (i: number) => (env.lit(d.nodes[i].id ?? "", d.nodes[i].label) ? c.set(T.color[i]) : off);
    d.nodes.forEach((_, i) => wood.setColorAt(i, color(i)));
    tipOf.forEach((i, k) => tips.setColorAt(k, color(i)));
    for (const m of [wood, tips]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  };
  return sceneView<Branches>(stage, env, {
    build(x, world) {
      d = x; T = grow(d);
      env.legend(T.legend);
      const n = d.nodes.length, from: THREE.Vector3[] = [], dir: THREE.Vector3[] = [], long: number[] = [], wide: number[] = [], place = d.nodes.map(() => ({ i: 0, of: 1 }));
      T.kids.forEach((k) => k.forEach((c, i) => { place[c] = { i, of: k.length }; }));
      d.nodes.forEach((b, i) => {
        if (b.parent < 0) { from.push(new THREE.Vector3()); dir.push(UP.clone()); long.push(34); wide.push(3); return; }
        const p = b.parent, { i: j, of } = place[i], main = T.kids[p].every((k) => T.leaves[k] <= T.leaves[i]);
        // Leave the lower part of a branch bare, and let the last piece carry on from its end.
        from.push(from[p].clone().addScaledVector(dir[p], long[p] * (of === 1 ? 1 : 0.35 + (0.65 * (j + 1)) / of)));
        const side = new THREE.Vector3(1, 0, 0).cross(dir[p]);
        if (side.lengthSq() < 0.01) side.set(0, 0, 1);
        side.normalize().applyAxisAngle(dir[p], GOLDEN * j + T.depth[i] * 1.3);
        const tilt = of === 1 ? 0.3 : main ? 0.45 : 0.95;
        dir.push(dir[p].clone().multiplyScalar(Math.cos(tilt)).addScaledVector(side, Math.sin(tilt)).addScaledVector(UP, 0.12).normalize());
        long.push(Math.max(2.2, 34 * 0.74 ** T.depth[i] * (0.45 + 0.75 * Math.sqrt(T.leaves[i] / T.leaves[p]))));
        wide.push(Math.min(wide[p] * 0.85, Math.max(0.14, 3 * T.thick[i])));
      });
      wood = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.7, 1, 1, 7), new THREE.MeshLambertMaterial(), n);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), box = new THREE.Box3();
      const end = (i: number) => from[i].clone().addScaledVector(dir[i], long[i]);
      for (let i = 0; i < n; i++) { q.setFromUnitVectors(UP, dir[i]); wood.setMatrixAt(i, m.compose(from[i].clone().addScaledVector(dir[i], long[i] / 2), q, new THREE.Vector3(wide[i], long[i], wide[i]))); box.expandByPoint(from[i]).expandByPoint(end(i)); }
      tipOf = d.nodes.map((_, i) => i).filter((i) => !T.kids[i].length);
      tips = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 9, 7), new THREE.MeshLambertMaterial(), tipOf.length);
      tipOf.forEach((i, k) => { const r = Math.max(0.55, wide[i] * 1.5); q.setFromUnitVectors(UP, dir[i]); tips.setMatrixAt(k, m.compose(end(i), q, new THREE.Vector3(r, r * 1.5, r))); });
      world.add(wood, tips);
      for (const i of d.nodes.map((_, i) => i).sort((a, b) => T.depth[a] - T.depth[b] || T.leaves[b] - T.leaves[a]).slice(0, 60)) { const s = label(d.nodes[i].name.slice(0, 32), 11, undefined, [0.5, 0]); s.position.copy(end(i)).y += 1; world.add(s); }
      paint();
      const center = box.getCenter(new THREE.Vector3());
      return { center, radius: Math.max(8, box.getSize(new THREE.Vector3()).length() * 0.27), from: new THREE.Vector3(0.5, 0.18, 1) };
    },
    pick: (h) => (h.object === wood ? T.info(h.instanceId!) : h.object === tips ? T.info(tipOf[h.instanceId!]) : null),
    select: paint,
  });
}
