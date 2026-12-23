import * as THREE from "three";
import { css } from "../color.ts";
import { date, num } from "../format.ts";
import { axisScale } from "./axis.ts";
import { label, lineSet, sceneView } from "./scene.ts";
import { seriesColor, seriesLegend } from "./series2d.ts";
import type { Env, Of } from "./view.ts";

const W = 120, H = 55;

/** Each series is its own ridge, one behind another, so they can be compared from the same floor. */
export function series3d(stage: HTMLElement, env: Env) {
  let d: Of<"series">;
  return sceneView<Of<"series">>(stage, env, {
    build(x, world) {
      d = x;
      env.legend(seriesLegend(d));
      const live = d.keys.map((_, i) => i).filter((i) => d.values[i].some((v) => v > 0));
      const n = d.x.length, gap = Math.min(14, 80 / Math.max(1, live.length)), deep = gap * live.length;
      const Y = axisScale({ label: "", type: "number" }, live.flatMap((i) => d.values[i]), false);
      const px = (i: number) => (n > 1 ? (i / (n - 1)) * W : 0);
      const grid: THREE.Vector3[] = [];
      for (const t of Y.ticks) {
        const y = Y.at(t) * H;
        grid.push(new THREE.Vector3(0, y, 0), new THREE.Vector3(W, y, 0));
        const s = label(num(t), 11, css("muted"), [1, 0.5]); s.position.set(-2, y, 0); world.add(s);
      }
      grid.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, deep), new THREE.Vector3(W, 0, 0), new THREE.Vector3(W, 0, deep));
      world.add(lineSet(grid, css("line")));
      // The largest goes at the back so it doesn't hide the rest; dated layers keep their order.
      const last = (i: number) => Math.max(...d.values[i]);
      const order = d.ordered ? live : [...live].sort((a, b) => last(b) - last(a));
      order.forEach((k, row) => {
        const s = new THREE.Shape();
        s.moveTo(0, 0);
        d.values[k].forEach((v, i) => s.lineTo(px(i), Math.max(0.02, Y.at(v) * H)));
        s.lineTo(px(n - 1), 0);
        const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: gap * 0.6, bevelEnabled: false }), new THREE.MeshLambertMaterial({ color: seriesColor(d, k), side: THREE.DoubleSide }));
        mesh.position.z = row * gap + gap * 0.2;
        mesh.userData.k = k;
        world.add(mesh);
        if (live.length <= 14 || row % Math.ceil(live.length / 14) === 0) { const t = label(d.keys[k], 11, undefined, [0, 0.5]); t.position.set(W + 2, 1.5, mesh.position.z + gap * 0.3); world.add(t); }
      });
      for (const [i, t] of [[0, d.x[0]], [n - 1, d.x[n - 1]]]) { const s = label(date(t), 11, css("muted"), [0.5, 1]); s.position.set(px(i), -1, deep + 2); world.add(s); }
      return { center: new THREE.Vector3(W / 2, H * 0.35, deep / 2), radius: W * 0.42, from: new THREE.Vector3(0.35, 0.6, 1) };
    },
    pick(h) {
      const k = h.object.userData.k;
      if (k === undefined) return null;
      const i = Math.max(0, Math.min(d.x.length - 1, Math.round((h.point.x / W) * (d.x.length - 1))));
      return { id: "", label: "", title: d.keys[k], lines: [`${date(d.x[i])}: ${num(d.values[k][i])} ${d.unit}`] };
    },
  });
}
