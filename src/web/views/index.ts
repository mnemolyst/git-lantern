import type { Shape } from "../../core/api.ts";
import { branches2d } from "./branches2d.ts";
import { branches3d } from "./branches3d.ts";
import { code } from "./code.ts";
import { graph2d } from "./graph2d.ts";
import { graph3d } from "./graph3d.ts";
import { points2d } from "./points2d.ts";
import { points3d } from "./points3d.ts";
import { series2d } from "./series2d.ts";
import { series3d } from "./series3d.ts";
import { table } from "./table.ts";
import { text } from "./text.ts";
import { tree2d } from "./tree2d.ts";
import { tree3d } from "./tree3d.ts";
import type { Env, View } from "./view.ts";

type Make = (stage: HTMLElement, env: Env) => View;
const views: Record<Shape["shape"], { "2d": Make; "3d"?: Make }> = {
  tree: { "2d": tree2d, "3d": tree3d },
  series: { "2d": series2d, "3d": series3d },
  points: { "2d": points2d, "3d": points3d },
  graph: { "2d": graph2d, "3d": graph3d },
  branches: { "2d": branches2d, "3d": branches3d },
  table: { "2d": table },
  code: { "2d": code },
  text: { "2d": text },
};
export const hasView = (shape: Shape["shape"], mode: "2d" | "3d") => !!views[shape][mode];
export const makeView = (shape: Shape["shape"], mode: "2d" | "3d", stage: HTMLElement, env: Env) => views[shape][mode]!(stage, env);
