import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { css } from "../color.ts";
import type { Env, Target, View } from "./view.ts";

/**
 * Shared 3D setup: camera, light, orbiting, picking. Draws only when something
 * changes. Left drag turns, Shift+drag pans, wheel zooms; right-click is kept
 * for menus, as in 2D.
 */
export function sceneView<D>(stage: HTMLElement, env: Env, impl: {
  /** Fill `world`. Return how to frame it. */
  build(data: D, world: THREE.Group): { center: THREE.Vector3; radius: number; from?: THREE.Vector3 };
  /** Name what the ray hit. */
  pick?(hit: THREE.Intersection): Target | null;
  select?(): void;
}): View {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(devicePixelRatio);
  stage.append(renderer.domElement);
  const canvas = renderer.domElement;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x999999, 2.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-0.6, 1, 0.45);
  scene.add(sun);
  let world = new THREE.Group();
  scene.add(world);
  const controls = new OrbitControls(camera, canvas);
  controls.mouseButtons.RIGHT = null;
  controls.maxPolarAngle = Math.PI * 0.95;
  // Sprites are sized as a share of the view, so pixels depend on the panel's height.
  const sizeLabels = () => {
    const unit = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, stage.clientHeight);
    world.traverse((o) => { if (o instanceof THREE.Sprite) { const h = o.userData.px * unit; o.scale.set(h * o.userData.aspect, h, 1); } });
  };
  // Hide labels that would land on one already shown. Earlier labels win.
  const spot = new THREE.Vector3();
  const declutter = () => {
    const W = stage.clientWidth, H = stage.clientHeight, taken: number[][] = [], keep: THREE.Sprite[] = [], rest: THREE.Sprite[] = [];
    camera.updateMatrixWorld();
    world.traverse((o) => { if (o instanceof THREE.Sprite) (o.userData.keep ? keep : rest).push(o); });
    for (const o of [...keep, ...rest]) {
      spot.copy(o.position).project(camera);
      const h = o.userData.px, w = h * o.userData.aspect, y0 = (o.userData.y0 ??= o.center.y);
      const clash = (y: number) => taken.some(([a, b, c, d]) => x < c && x + w > a && y < d && y + h > b);
      const x = ((spot.x + 1) / 2) * W - o.center.x * w, y = ((1 - spot.y) / 2) * H - (1 - y0) * h;
      // Labels that must stay move up or down to where there's room.
      const tries = o.userData.keep ? [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6] : [0];
      const shift = tries.find((k) => !clash(y - k * h * 0.8));
      o.visible = shift !== undefined || !!o.userData.keep;
      o.center.y = y0 - (shift ?? 0) * 0.8;
      if (o.visible) { const at = y - (shift ?? 0) * h * 0.8; taken.push([x, at, x + w, at + h]); }
    }
  };
  let queued = 0, framed = false;
  const render = () => { queued ||= requestAnimationFrame(() => { queued = 0; declutter(); renderer.render(scene, camera); }); };
  controls.addEventListener("change", render);

  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  const hit = (e: MouseEvent): Target | null => {
    if (!impl.pick) return null;
    const r = canvas.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    ray.setFromCamera(mouse, camera);
    for (const h of ray.intersectObject(world, true)) { if (h.object instanceof THREE.Sprite || h.object instanceof THREE.Line) continue; return impl.pick(h); }
    return null;
  };
  let down = [0, 0];
  canvas.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener("pointermove", (e) => { if (e.buttons) return env.untip(); const t = hit(e); canvas.style.cursor = t?.id ? "pointer" : ""; if (t) env.tip(e, t.title, t.lines); else env.untip(); });
  canvas.addEventListener("pointerleave", () => env.untip());
  canvas.addEventListener("click", (e) => { if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) { const t = hit(e); env.select(t?.id ? t : null); } });
  canvas.addEventListener("dblclick", (e) => { const t = hit(e); if (t?.id) env.focus(t.id); });
  canvas.addEventListener("contextmenu", (e) => { const t = hit(e); if (t?.id) env.menu(e, t); });

  const clear = () => {
    drop(world);
    scene.remove(world);
  };
  return {
    update(d) {
      clear();
      world = new THREE.Group();
      scene.add(world);
      const { center, radius, from } = impl.build(d as D, world);
      // Keep the viewer's angle when only the data changed.
      if (!framed) {
        framed = true;
        controls.target.copy(center);
        camera.position.copy(center).add((from ?? new THREE.Vector3(0.55, 0.75, 1)).normalize().multiplyScalar(radius * 3 * Math.max(1, stage.clientHeight / stage.clientWidth)));
        camera.near = radius / 100; camera.far = radius * 40;
        camera.updateProjectionMatrix();
        controls.update();
      }
      sizeLabels();
      render();
    },
    resize(w, h) { sizeLabels(); renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); render(); },
    select() { impl.select?.(); sizeLabels(); render(); },
    destroy() { cancelAnimationFrame(queued); clear(); controls.dispose(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); },
  };
}

/** Free what an object holds on the graphics card. */
export const drop = (root: THREE.Object3D) => root.traverse((o: any) => { o.geometry?.dispose(); for (const m of [o.material].flat()) { m?.map?.dispose(); m?.dispose(); } if (o instanceof THREE.InstancedMesh) o.dispose(); });

/**
 * Text that always faces the viewer and stays `size` pixels tall at any zoom.
 * `anchor` is the point of the text that sits on its position: [0, 0] is bottom left.
 */
export function label(text: string, size = 12, color = css("text"), anchor: [number, number] = [0.5, 0.5]): THREE.Sprite {
  const c = document.createElement("canvas"), g = c.getContext("2d")!, px = 44, font = `600 ${px}px system-ui`;
  g.font = font;
  if (text.length > 34) text = text.slice(0, 33) + "…";
  c.width = Math.ceil(g.measureText(text).width) + 16; c.height = px * 1.4;
  g.font = font; g.textBaseline = "middle"; g.lineWidth = 9; g.lineJoin = "round";
  g.strokeStyle = css("surface"); g.strokeText(text, 8, c.height / 2);
  g.fillStyle = color; g.fillText(text, 8, c.height / 2);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, transparent: true, sizeAttenuation: false }));
  s.center.set(...anchor);
  s.userData = { px: size * 1.4, aspect: c.width / c.height };
  s.renderOrder = 10;
  return s;
}
export const lineSet = (points: THREE.Vector3[], color: string, opacity = 1) =>
  new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
