import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeURL from "node:url";

import { BRAND_ASSET_PATHS } from "../../scripts/lib/brand-assets.ts";

const require = NodeModule.createRequire(new URL("../../scripts/package.json", import.meta.url));
const sharp = require("sharp");
const root = NodeURL.fileURLToPath(new URL("../../", import.meta.url));
if (NodeProcess.argv.length !== 2) {
  throw new Error("Usage: node agentd/scripts/regenerate-welcome-mark.mjs");
}
const asset = (name) => NodePath.join(root, "apps/mobile/assets", name);

const FRAME = { width: 1920, height: 1140 };
const LAYER = { width: 420, height: 324 };
// At rest the orbits layer covers the top of the frame (270 of 380 units).
const ORBITS = { width: FRAME.width, height: 810 };
// The box upstream's mark filled in the layer. The N keeps its centre and height.
const UPSTREAM = { x: 38, y: 58, width: 345, height: 219 };
const SIZE = UPSTREAM.height;
// `motion()` in client-runtime/welcome-motion, at 3 px per unit: the layer's place in frame 0
// (32 units low, horizon at 28%) and at rest.
const MARK_X = 750;
const MARK_Y_START = 342;
const MARK_Y_REST = 246;
const HORIZON_DROP = 96;
const HORIZON_OPACITY = 0.28;

// The icon's gold is about 1.5:1 on white, so the light artwork uses darker stops.
const LIGHT_STOPS = [
  ["#4a72cf", "#3559b5"],
  ["#6f9cf5", "#4a72cf"],
  ["#f2d388", "#b47d1c"],
  ["#cf9c36", "#8f6212"],
];

const markSvg = await NodeFSP.readFile(
  NodePath.join(root, BRAND_ASSET_PATHS.productionIconComposerProject, "Assets", "text.svg"),
  "utf8",
);
if (!/<svg[^>]*\sviewBox="0 0 100 100"/.test(markSvg)) {
  throw new Error("text.svg no longer has the view box 0 0 100 100");
}
const lightMarkSvg = LIGHT_STOPS.reduce((svg, [from, to]) => {
  if (!svg.includes(from)) throw new Error(`text.svg no longer uses ${from}`);
  return svg.replace(from, to);
}, markSvg);

// The loops below index by these sizes; artwork of another size would come out shifted, without an error.
async function readPixels(file, size) {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== size.width || info.height !== size.height) {
    const name = typeof file === "string" ? NodePath.relative(root, file) : "the rendered mark";
    throw new Error(
      `${name} is ${info.width}x${info.height}, not ${size.width}x${size.height}: check the geometry constants`,
    );
  }
  return data;
}

function renderLayer(svg) {
  const body = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  const x = UPSTREAM.x + (UPSTREAM.width - SIZE) / 2;
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${LAYER.width}" height="${LAYER.height}">` +
        `<svg x="${x}" y="${UPSTREAM.y}" width="${SIZE}" height="${SIZE}" viewBox="0 0 100 100">` +
        `${body}</svg></svg>`,
    ),
  )
    .png()
    .toBuffer();
}

/** Redraws the box upstream's mark filled: `background` there, then the mark layer on top. */
function replaceMark(frame, layer, layerY, background) {
  for (let y = UPSTREAM.y; y < UPSTREAM.y + UPSTREAM.height; y++) {
    for (let x = UPSTREAM.x; x < UPSTREAM.x + UPSTREAM.width; x++) {
      const from = (y * LAYER.width + x) * 4;
      const to = ((y + layerY) * FRAME.width + x + MARK_X) * 4;
      const alpha = layer[from + 3] / 255;
      for (let c = 0; c < 3; c++) {
        const value = background(to + c) * (1 - alpha) + layer[from + c] * alpha;
        frame[to + c] = Math.max(0, Math.min(255, Math.round(value)));
      }
    }
  }
}

const encodeFrame = (pixels) => sharp(pixels, { raw: { ...FRAME, channels: 4 } }).removeAlpha();

/**
 * The still is lit more warmly than the layers, so its background is the layers plus that
 * difference, carried smoothly inwards from the edge of the box.
 */
function stillBackground(still, horizon, orbits) {
  const layers = Float64Array.from(horizon);
  for (let i = 0; i < orbits.length; i += 4) {
    const alpha = orbits[i + 3] / 255;
    for (let c = 0; c < 3; c++) layers[i + c] = layers[i + c] * (1 - alpha) + orbits[i + c] * alpha;
  }
  const left = MARK_X + UPSTREAM.x - 1;
  const top = MARK_Y_REST + UPSTREAM.y - 1;
  const width = UPSTREAM.width + 2;
  const height = UPSTREAM.height + 2;
  const difference = [0, 1, 2].map((c) => {
    // The median of the pixels just outside keeps a star or an orbit light from smearing inwards.
    const outside = (x, y) => {
      const values = [];
      for (let dy = -6; dy <= 6; dy++) {
        for (let dx = -6; dx <= 6; dx++) {
          const px = x + dx;
          const py = y + dy;
          if (px > 0 && px < width - 1 && py > 0 && py < height - 1) continue;
          const i = ((py + top) * FRAME.width + px + left) * 4 + c;
          values.push(still[i] - layers[i]);
        }
      }
      return values.sort((a, b) => a - b)[values.length >> 1];
    };
    const grid = new Float64Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
          grid[y * width + x] = outside(x, y);
        }
      }
    }
    for (let pass = 0; pass < 1500; pass++) {
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const i = y * width + x;
          const mean = (grid[i - 1] + grid[i + 1] + grid[i - width] + grid[i + width]) / 4;
          grid[i] += 1.97 * (mean - grid[i]);
        }
      }
    }
    return grid;
  });
  return (index) => {
    const pixel = index >> 2;
    const x = (pixel % FRAME.width) - left;
    const y = Math.floor(pixel / FRAME.width) - top;
    return layers[index] + difference[index & 3][y * width + x];
  };
}

// Written only once every image is ready, so a failure leaves the artwork as it was.
const outputs = [];
const layers = {};
for (const [folder, splash, svg, backdrop] of [
  ["welcome-motion", "splash/welcome-dark.png", markSvg, 0],
  ["welcome-motion/light", "splash/welcome-light.png", lightMarkSvg, 255],
]) {
  const png = await renderLayer(svg);
  const layer = await readPixels(png, LAYER);
  const horizon = await readPixels(asset(`${folder}/horizon.jpg`), FRAME);
  const frame = await readPixels(asset(splash), FRAME);
  layers[folder] = layer;
  replaceMark(
    frame,
    layer,
    MARK_Y_START,
    (index) =>
      backdrop * (1 - HORIZON_OPACITY) +
      horizon[index - HORIZON_DROP * FRAME.width * 4] * HORIZON_OPACITY,
  );
  outputs.push([`${folder}/mark.png`, png]);
  outputs.push([splash, await encodeFrame(frame).png({ compressionLevel: 9 }).toBuffer()]);
}

const still = await readPixels(asset("welcome.jpg"), FRAME);
replaceMark(
  still,
  layers["welcome-motion"],
  MARK_Y_REST,
  stillBackground(
    still,
    await readPixels(asset("welcome-motion/horizon.jpg"), FRAME),
    await readPixels(asset("welcome-motion/orbits.png"), ORBITS),
  ),
);
// The quantisation, sampling and scan order of upstream's file.
outputs.push([
  "welcome.jpg",
  await encodeFrame(still)
    .jpeg({ quality: 95, quantisationTable: 3, chromaSubsampling: "4:4:4", progressive: true })
    .toBuffer(),
]);
for (const [name, bytes] of outputs) await NodeFSP.writeFile(asset(name), bytes);
