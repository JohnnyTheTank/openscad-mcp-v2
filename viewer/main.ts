/**
 * The 3D viewer of show_model, running in the host's sandboxed iframe (MCP Apps).
 *
 * show_model's result names the design; the mesh comes from the app-only tool viewer_mesh, and a
 * changed parameter is saved with set_parameters (without images), then the mesh is loaded again.
 * Bundled with three.js and the App bridge into one HTML file by scripts/build-viewer.ts: hosts
 * block scripts from other origins.
 */
import {
  App,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiDisplayMode,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

type Scalar = number | string | boolean;
type Value = Scalar | (Scalar | Scalar[])[];

interface Param {
  name: string;
  type: "number" | "string" | "boolean";
  initial: Value;
  caption?: string;
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { name: string; value: number | string }[];
}

interface MeshData {
  triangles: number;
  vertices: number;
  min: [number, number, number];
  size: [number, number, number];
  positions: string;
  indices: string;
  indexType: "uint16" | "uint32";
}

interface MeshResult {
  name: string;
  version: number;
  size_mm: [number, number, number];
  parameters: Param[];
  mesh: MeshData;
}

type ToolResult = Awaited<ReturnType<App["callServerTool"]>>;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const viewerEl = $<HTMLDivElement>("viewer");
const stage = $<HTMLDivElement>("stage");
const canvas = $<HTMLCanvasElement>("canvas");
const nameEl = $<HTMLElement>("name");
const metaEl = $<HTMLElement>("meta");
const paramsEl = $<HTMLDivElement>("params");
const fields = $<HTMLFieldSetElement>("fields");
const statusEl = $<HTMLDivElement>("status");
const overlay = $<HTMLDivElement>("overlay");
const overlayText = $<HTMLSpanElement>("overlay-text");
const fullscreenBtn = $<HTMLButtonElement>("fullscreen");

// ---- three.js scene: Z is up, as in OpenSCAD; the part stands on the bed at z = 0. ----

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, canvas);
controls.addEventListener("change", () => draw());

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 1.6);
camera.add(key);
key.position.set(0.5, 1, 0.3);
scene.add(camera);

const material = new THREE.MeshStandardMaterial({
  color: 0xe8b23a,
  roughness: 0.6,
  metalness: 0.02,
  flatShading: true,
  side: THREE.DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});
const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x3b2a06, transparent: true, opacity: 0.35 });
let model: THREE.Group | undefined;
let grid: THREE.Group | undefined;
let box = new THREE.Box3(new THREE.Vector3(-10, -10, 0), new THREE.Vector3(10, 10, 10));
let dark = false;

function draw() {
  renderer.render(scene, camera);
}

function resize() {
  const { clientWidth: w, clientHeight: h } = stage;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  viewerEl.classList.toggle("wide", viewerEl.clientWidth >= 720 && paramsEl.childElementCount > 0);
  draw();
}
new ResizeObserver(resize).observe(viewerEl);

/** A bed grid around the part: 10 mm cells, a bolder line every 50 mm. */
function makeGrid() {
  if (grid) scene.remove(grid);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const half = Math.max(30, Math.ceil((Math.max(size.x, size.y) * 0.8 + 10) / 10) * 10);
  const cx = Math.round(center.x / 10) * 10;
  const cy = Math.round(center.y / 10) * 10;
  const fine: number[] = [];
  const bold: number[] = [];
  for (let v = -half; v <= half; v += 10) {
    const x = cx + v;
    const y = cy + v;
    (x % 50 === 0 ? bold : fine).push(x, cy - half, 0, x, cy + half, 0);
    (y % 50 === 0 ? bold : fine).push(cx - half, y, 0, cx + half, y, 0);
  }
  const lines = (pts: number[], opacity: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return new THREE.LineSegments(
      g,
      new THREE.LineBasicMaterial({ color: dark ? 0xffffff : 0x000000, transparent: true, opacity }),
    );
  };
  grid = new THREE.Group();
  grid.add(lines(fine, dark ? 0.1 : 0.06), lines(bold, dark ? 0.22 : 0.14));
  // Axes through the origin: X red, Y green, as in OpenSCAD.
  const axis = (to: [number, number, number], color: number) => {
    const g = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(...to),
    ]);
    return new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 }));
  };
  const len = Math.max(10, Math.min(half * 0.3, 40));
  grid.add(axis([len, 0, 0], 0xd04040), axis([0, len, 0], 0x3a9a3a));
  scene.add(grid);
}

const VIEWS: Record<string, [number, number, number]> = {
  iso: [1, -1.15, 0.85],
  front: [0, -1, 0.0001],
  right: [1, 0, 0.0001],
  top: [0, -0.0001, 1],
};

/** Fits the part into the view: from a named side, or from where the camera looks now. */
function frame(view?: string) {
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const r = Math.max(sphere.radius, 1);
  const dist = (r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * (camera.aspect < 1 ? 1.35 : 1.1);
  const dir = view
    ? new THREE.Vector3(...VIEWS[view]!).normalize()
    : camera.position.clone().sub(controls.target).normalize();
  controls.target.copy(sphere.center);
  camera.position.copy(sphere.center).addScaledVector(dir, dist);
  camera.near = dist / 1000;
  camera.far = dist * 100;
  camera.updateProjectionMatrix();
  controls.update();
  draw();
}

for (const b of $("views").querySelectorAll<HTMLButtonElement>("button")) {
  b.addEventListener("click", () => frame(b.dataset.view));
}

/** The packed mesh of viewer_mesh (src/mesh/compact.ts) as a three.js geometry. */
function toGeometry(m: MeshData): THREE.BufferGeometry {
  const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
  const q = new Uint16Array(bytes(m.positions));
  const pos = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) {
    const a = i % 3;
    pos[i] = m.min[a]! + (q[i]! / 65535) * m.size[a]!;
  }
  const idx =
    m.indexType === "uint16" ? new Uint16Array(bytes(m.indices)) : new Uint32Array(bytes(m.indices));
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingBox();
  return g;
}

function showMesh(m: MeshData, refit: boolean) {
  if (model) {
    scene.remove(model);
    for (const child of model.children) (child as THREE.Mesh).geometry.dispose();
  }
  const geometry = toGeometry(m);
  model = new THREE.Group();
  model.add(new THREE.Mesh(geometry, material));
  model.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), edgeMaterial));
  scene.add(model);
  box = geometry.boundingBox!.clone();
  makeGrid();
  // A first load starts in the iso view; after a change the part is fitted again from the same side.
  frame(refit ? "iso" : undefined);
}

// ---- Host connection ----

const app = new App({ name: "OpenSCAD 3D viewer", version: "1.0.0" }, {});
let design: string | undefined;
let version: number | undefined;
let params: Param[] = [];
let loadedOnce = false;
let busy = false;
const changes: string[] = [];

function applyContext(ctx: McpUiHostContext | undefined) {
  if (!ctx) return;
  if (ctx.theme) {
    dark = ctx.theme === "dark";
    document.documentElement.classList.toggle("dark", dark);
    edgeMaterial.color.set(dark ? 0x000000 : 0x3b2a06);
    if (model) makeGrid();
  }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  if (ctx.availableDisplayModes) fullscreenBtn.hidden = !ctx.availableDisplayModes.includes("fullscreen");
  if (ctx.displayMode) setDisplayMode(ctx.displayMode);
  const inset = ctx.safeAreaInsets;
  if (inset)
    document.body.style.padding = `${inset.top}px ${inset.right}px ${inset.bottom}px ${inset.left}px`;
  draw();
}

let displayMode: McpUiDisplayMode = "inline";
function setDisplayMode(mode: McpUiDisplayMode) {
  displayMode = mode;
  viewerEl.classList.toggle("fullscreen", mode === "fullscreen");
  resize();
}

fullscreenBtn.addEventListener("click", async () => {
  const wanted = displayMode === "fullscreen" ? "inline" : "fullscreen";
  const res = await app.requestDisplayMode({ mode: wanted }).catch(() => undefined);
  if (res?.mode) setDisplayMode(res.mode);
});

$("reload").addEventListener("click", () => void loadMesh(false));

const textOf = (r: { content?: ToolResult["content"] }) =>
  (r.content ?? [])
    .filter((c) => c.type === "text")
    .map((c) => (c as { text: string }).text)
    .join("\n");

function setStatus(text: string, error = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", error);
}

function setBusy(on: boolean, text = "Rendering…") {
  busy = on;
  fields.disabled = on;
  overlay.hidden = !on;
  overlayText.textContent = text;
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

async function loadMesh(refit: boolean) {
  if (!design) return;
  setBusy(true);
  try {
    const r = await app.callServerTool({ name: "viewer_mesh", arguments: { name: design } });
    if (r.isError) {
      setStatus(textOf(r), true);
      return;
    }
    const data = r.structuredContent as unknown as MeshResult;
    version = data.version;
    params = data.parameters ?? [];
    showMesh(data.mesh, refit || !loadedOnce);
    loadedOnce = true;
    const [x, y, z] = data.size_mm;
    metaEl.textContent = `v${version} · ${fmt(x)} × ${fmt(y)} × ${fmt(z)} mm · ${data.mesh.triangles.toLocaleString("en")} triangles`;
    renderParams();
    if (!statusEl.classList.contains("error") || refit) setStatus(statusEl.textContent ?? "");
  } catch (e) {
    setStatus(`The viewer could not load the model: ${(e as Error).message}`, true);
  } finally {
    setBusy(false);
  }
}

const display = (v: Value) => (Array.isArray(v) ? JSON.stringify(v).replaceAll(",", ", ") : String(v));

async function change(p: Param, value: Value) {
  if (!design || busy) return;
  const before = p.initial;
  setBusy(true, "Saving and rendering…");
  setStatus("");
  try {
    const r = await app.callServerTool({
      name: "set_parameters",
      arguments: { name: design, params: { [p.name]: value }, preview: false },
    });
    if (r.isError) {
      setStatus(textOf(r), true);
      renderParams();
      return;
    }
    const saved = (r.structuredContent as { version?: number } | undefined)?.version;
    changes.push(
      `${p.name}: ${display(before)} → ${display(value)}${saved !== undefined ? ` (saved as version ${saved})` : ""}`,
    );
    setStatus(`Saved ${p.name} = ${display(value)}${saved !== undefined ? ` as version ${saved}` : ""}.`);
    // The model reads this with the next message; keep it short and cumulative.
    void app
      .updateModelContext({
        content: [
          {
            type: "text",
            text: `In the 3D viewer of design "${design}" the user changed parameters (each saved with set_parameters): ${changes.slice(-20).join("; ")}.`,
          },
        ],
      })
      .catch(() => undefined);
  } catch (e) {
    setStatus(`Saving failed: ${(e as Error).message}`, true);
    setBusy(false);
    return;
  }
  await loadMesh(false);
}

function control(p: Param): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "param";
  const label = document.createElement("label");
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = p.name;
  name.title = p.name;
  const value = document.createElement("span");
  value.className = "value";
  value.textContent = display(p.initial);
  label.append(name, value);
  wrap.append(label);
  const id = `p-${p.name}`;
  label.htmlFor = id;
  let input: HTMLInputElement | HTMLSelectElement | undefined;

  if (Array.isArray(p.initial)) {
    wrap.classList.add("fixed");
  } else if (p.options?.length) {
    const select = document.createElement("select");
    for (const o of p.options) {
      const opt = document.createElement("option");
      opt.value = String(o.value);
      opt.textContent = o.name === String(o.value) ? o.name : `${o.name} (${o.value})`;
      opt.selected = o.value === p.initial;
      select.append(opt);
    }
    select.addEventListener("change", () => {
      const picked = p.options!.find((o) => String(o.value) === select.value);
      if (picked) void change(p, picked.value);
    });
    input = select;
    value.hidden = true;
  } else if (p.type === "boolean") {
    wrap.classList.add("check");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = p.initial === true;
    box.addEventListener("change", () => void change(p, box.checked));
    label.prepend(box);
    value.hidden = true;
    box.id = id;
  } else if (p.type === "number" && p.min !== undefined && p.max !== undefined) {
    const range = document.createElement("input");
    range.type = "range";
    range.min = String(p.min);
    range.max = String(p.max);
    range.step = String(p.step ?? 1);
    range.value = String(p.initial);
    range.addEventListener("input", () => {
      value.textContent = range.value;
    });
    range.addEventListener("change", () => void change(p, Number(range.value)));
    input = range;
  } else if (p.type === "number") {
    const num = document.createElement("input");
    num.type = "number";
    num.step = "any";
    num.value = String(p.initial);
    num.addEventListener("change", () => {
      if (num.value !== "" && Number.isFinite(Number(num.value))) void change(p, Number(num.value));
    });
    input = num;
    value.hidden = true;
  } else {
    const txt = document.createElement("input");
    txt.type = "text";
    txt.value = String(p.initial);
    txt.addEventListener("change", () => void change(p, txt.value));
    input = txt;
    value.hidden = true;
  }
  if (input) {
    input.id = id;
    wrap.append(input);
  }
  if (p.caption) {
    const hint = document.createElement("div");
    hint.className = "hint";
    hint.textContent = p.caption;
    wrap.append(hint);
  }
  if (Array.isArray(p.initial)) {
    const hint = document.createElement("div");
    hint.className = "hint";
    hint.textContent = "A list: ask Claude to change it.";
    wrap.append(hint);
  }
  return wrap;
}

function renderParams() {
  paramsEl.replaceChildren();
  if (!params.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "This design has no Customizer parameters.";
    paramsEl.append(empty);
  }
  const groups = new Set(params.map((p) => p.group ?? ""));
  let current: string | undefined;
  for (const p of params) {
    const g = p.group ?? "";
    if (groups.size > 1 && g !== current) {
      const head = document.createElement("div");
      head.className = "group";
      head.textContent = g || "Parameters";
      paramsEl.append(head);
    }
    current = g;
    paramsEl.append(control(p));
  }
  resize();
}

app.ontoolinput = ({ arguments: args }) => {
  const name = args?.name;
  if (typeof name === "string" && !design) {
    design = name;
    nameEl.textContent = name;
  }
};

app.ontoolresult = (r) => {
  if (r.isError) {
    setBusy(false);
    setStatus(textOf(r), true);
    return;
  }
  const data = r.structuredContent as { name?: string; parameters?: Param[] } | undefined;
  if (data?.name) {
    design = data.name;
    nameEl.textContent = data.name;
  }
  if (data?.parameters) {
    params = data.parameters;
    renderParams();
  }
  void loadMesh(true);
};

app.onhostcontextchanged = (ctx) => applyContext(ctx);

setBusy(true, "Waiting for the model…");
fields.disabled = false;
resize();
frame("iso");
await app.connect();
applyContext(app.getHostContext());
