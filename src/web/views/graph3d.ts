import * as THREE from "three";
import { css } from "../color.ts";
import { state } from "../state.ts";
import { type Placed, settle } from "./force.ts";
import { drop, label, lineSet, sceneView } from "./scene.ts";
import type { Env, Of } from "./view.ts";

export function graph3d(stage: HTMLElement, env: Env) {
  let G: ReturnType<typeof settle>, balls: THREE.InstancedMesh, lines: THREE.LineSegments[] = [], group: THREE.Group, extra: THREE.Object3D[] = [], directed = false;
  const at = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z);
  const name = (p: Placed, keep = false) => { const s = label(p.n.name, 11, undefined, [0.5, 0]); s.position.copy(at(p)).y += p.r * 0.7 + 1; s.userData.keep = keep; return s; };
  const paint = () => {
    const on = (p: Placed) => env.lit(p.n.id, p.n.label);
    const mine = state.selected ? G.edges.filter((e) => on(e.a) || on(e.b)) : [];
    const lit = new Set([...G.nodes.filter(on), ...mine.flatMap((e) => [e.a, e.b])]);
    const c = new THREE.Color(), off = new THREE.Color(css("empty"));
    G.nodes.forEach((p, i) => balls.setColorAt(i, lit.has(p) ? c.set(p.color) : off));
    if (balls.instanceColor) balls.instanceColor.needsUpdate = true;
    for (const l of lines) (l.material as THREE.LineBasicMaterial).opacity = l.userData.opacity * (state.selected ? 0.2 : 1);
    for (const o of extra) { group.remove(o); drop(o); }
    // Lines are one pixel wide in WebGL, so chosen links are drawn as thin rods.
    extra = mine.map((e) => {
      const a = at(e.a), b = at(e.b), long = a.distanceTo(b), r = 0.25 + 0.7 * e.weight;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(r, r, long, 8), new THREE.MeshLambertMaterial({ color: css("accent") }));
      rod.position.copy(a).add(b).multiplyScalar(0.5);
      rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
      if (!directed) return [rod];
      const tip = new THREE.Mesh(new THREE.ConeGeometry(r * 2.6, r * 7, 10), rod.material);
      tip.position.copy(at(e.b)).addScaledVector(b, -(e.b.r * 0.7 + r * 3.5));
      tip.quaternion.copy(rod.quaternion);
      return [rod, tip];
    }).flat();
    if (state.selected) for (const p of [...lit].sort((a, b) => Number(on(b)) - Number(on(a)) || b.r - a.r)) extra.push(name(p, true));
    if (extra.length) group.add(...extra);
  };
  return sceneView<Of<"graph">>(stage, env, {
    build(d, world) {
      directed = !!d.directed;
      G = settle(d, 3);
      env.legend(G.legend);
      group = world; extra = [];
      balls = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshLambertMaterial(), G.nodes.length);
      const m = new THREE.Matrix4();
      G.nodes.forEach((p, i) => balls.setMatrixAt(i, m.makeScale(p.r * 0.7, p.r * 0.7, p.r * 0.7).setPosition(at(p))));
      // Three strengths of line: WebGL can't vary width, so opacity carries it.
      lines = [[0, 0.34, 0.25], [0.34, 0.67, 0.5], [0.67, 1.01, 0.9]].map(([lo, hi, o]) => {
        const l = lineSet(G.edges.filter((e) => e.weight >= lo && e.weight < hi).flatMap((e) => [at(e.a), at(e.b)]), css("muted"), o);
        l.material.transparent = true; l.userData.opacity = o;
        return l;
      });
      world.add(...lines, balls);
      const radius = Math.max(40, ...G.nodes.map((p) => at(p).length()));
      for (const p of [...G.nodes].sort((a, b) => b.r - a.r).slice(0, 14)) world.add(name(p));
      paint();
      return { center: new THREE.Vector3(), radius: radius * 0.65 };
    },
    pick: (h) => (h.object === balls ? G.info(G.nodes[h.instanceId!]) : null),
    select: paint,
  });
}
