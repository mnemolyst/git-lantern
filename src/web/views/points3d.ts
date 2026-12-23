import * as THREE from "three";
import { css } from "../color.ts";
import { related } from "../state.ts";
import { axisScale } from "./axis.ts";
import { pointInfo } from "./points2d.ts";
import { label, lineSet, sceneView } from "./scene.ts";
import type { Env, Of } from "./view.ts";

const S = 100;
export function points3d(stage: HTMLElement, env: Env) {
  let d: Of<"points">, dots: THREE.InstancedMesh;
  const paint = () => {
    const on = new THREE.Color(css("accent")), off = new THREE.Color(css("empty"));
    d.items.forEach((i, k) => dots.setColorAt(k, related(i.id, i.label) ? on : off));
    if (dots.instanceColor) dots.instanceColor.needsUpdate = true;
  };
  return sceneView<Of<"points">>(stage, env, {
    build(x, world) {
      d = x;
      env.legend([]);
      const V = (x: number, y: number, z: number) => new THREE.Vector3(x * S, y * S, z * S);
      const at = [d.x, d.y, d.z].map((a, k) => axisScale(a, d.items.map((i) => [i.x, i.y, i.z][k]), d.log));
      const grid: THREE.Vector3[] = [];
      // z runs toward the viewer, so its low end is at the back wall.
      for (const t of at[0].ticks) { const u = at[0].at(t); grid.push(V(u, 0, 0), V(u, 0, 1), V(u, 0, 0), V(u, 1, 0)); }
      for (const t of at[1].ticks) { const u = at[1].at(t); grid.push(V(0, u, 0), V(1, u, 0), V(0, u, 0), V(0, u, 1)); }
      for (const t of at[2].ticks) { const u = at[2].at(t); grid.push(V(0, 0, u), V(1, 0, u), V(0, 0, u), V(0, 1, u)); }
      world.add(lineSet(grid, css("line")));
      const name = (text: string, p: THREE.Vector3, size: number, color?: string, anchor?: [number, number]) => { const s = label(text, size, color, anchor); s.position.copy(p); world.add(s); };
      name(`${d.x.label} →`, V(0.5, 0, 1.12), 12, undefined, [0.5, 1]); name(`${d.y.label} ↑`, V(0, 1.05, 0), 12, undefined, [0.5, 0]); name(`${d.z.label} →`, V(1.12, 0, 0.5), 12, undefined, [0, 1]);
      const ends = (k: number, p: (u: number) => THREE.Vector3) => { const t = at[k].ticks; if (t.length) name(at[k].text(t[t.length - 1]), p(at[k].at(t[t.length - 1])), 11, css("muted")); };
      ends(0, (u) => V(u, -0.03, 1.04)); ends(1, (u) => V(-0.05, u, 0)); ends(2, (u) => V(1.05, -0.02, u));
      const most = Math.max(1, ...d.items.map((i) => i.size));
      dots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 18, 12), new THREE.MeshLambertMaterial(), d.items.length);
      const m = new THREE.Matrix4(), stems: THREE.Vector3[] = [];
      const pos = d.items.map((i) => V(at[0].at(i.x), at[1].at(i.y), at[2].at(i.z)));
      d.items.forEach((i, k) => {
        const r = 1 + 3 * Math.sqrt(Math.max(0, i.size) / most);
        dots.setMatrixAt(k, m.makeScale(r, r, r).setPosition(pos[k]));
        // A stem to the floor makes the position readable without turning the view.
        stems.push(pos[k], pos[k].clone().setY(0));
      });
      paint();
      world.add(dots, lineSet(stems, css("muted"), 0.35));
      const score = (k: number) => at[0].at(d.items[k].x) + at[1].at(d.items[k].y);
      for (const k of d.items.map((_, k) => k).sort((a, b) => score(b) - score(a)).slice(0, 6)) name(d.items[k].name, pos[k].clone().add(new THREE.Vector3(0, 4, 0)), 11, undefined, [0.5, 0]);
      return { center: new THREE.Vector3(S / 2, S * 0.45, S / 2), radius: S * 0.88 };
    },
    pick: (h) => (h.object === dots ? pointInfo(d, d.items[h.instanceId!], true) : null),
    select: paint,
  });
}
