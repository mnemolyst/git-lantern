import * as THREE from "three";
import { css } from "../color.ts";
import { related } from "../state.ts";
import { settle } from "./force.ts";
import { label, lineSet, sceneView } from "./scene.ts";
import type { Env, Of } from "./view.ts";

export function graph3d(stage: HTMLElement, env: Env) {
  let G: ReturnType<typeof settle>, balls: THREE.InstancedMesh;
  const paint = () => {
    const c = new THREE.Color(), off = new THREE.Color(css("empty"));
    G.nodes.forEach((p, i) => balls.setColorAt(i, related(p.n.id, p.n.label) ? c.set(p.color) : off));
    if (balls.instanceColor) balls.instanceColor.needsUpdate = true;
  };
  return sceneView<Of<"graph">>(stage, env, {
    build(d, world) {
      G = settle(d, 3);
      env.legend(G.legend);
      const at = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z);
      balls = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshLambertMaterial(), G.nodes.length);
      const m = new THREE.Matrix4();
      G.nodes.forEach((p, i) => balls.setMatrixAt(i, m.makeScale(p.r * 0.7, p.r * 0.7, p.r * 0.7).setPosition(at(p))));
      paint();
      // Three strengths of line: WebGL can't vary width, so opacity carries it.
      for (const [lo, hi, o] of [[0, 0.34, 0.25], [0.34, 0.67, 0.5], [0.67, 1.01, 0.9]]) world.add(lineSet(G.edges.filter((e) => e.weight >= lo && e.weight < hi).flatMap((e) => [at(e.a), at(e.b)]), css("muted"), o));
      world.add(balls);
      const radius = Math.max(40, ...G.nodes.map((p) => at(p).length()));
      for (const p of [...G.nodes].sort((a, b) => b.r - a.r).slice(0, 14)) { const s = label(p.n.name, 11, undefined, [0.5, 0]); s.position.copy(at(p)).y += p.r * 0.7 + 1; world.add(s); }
      return { center: new THREE.Vector3(), radius: radius * 0.65 };
    },
    pick: (h) => (h.object === balls ? G.info(G.nodes[h.instanceId!]) : null),
    select: paint,
  });
}
