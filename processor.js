// The HQ recipe: Crate's colour field, floating-point smoothing, one final
// quantization with deterministic triangular dither. No image leaves the browser.
export const WIDTH = 3840;
export const HEIGHT = 2160;
export const DEFAULTS = Object.freeze({ softness: 10, depth: 0 });

export function gaussianBlur(input, width, height, sigma) {
  if (sigma === 0) return input.slice();
  const radius = Math.ceil(sigma * 3);
  const kernel = Array.from(
    { length: radius * 2 + 1 },
    (_, i) => Math.exp(-0.5 * ((i - radius) / sigma) ** 2),
  );
  const total = kernel.reduce((a, b) => a + b, 0);
  kernel.forEach((v, i) => {
    kernel[i] = v / total;
  });
  const temp = new Float32Array(input.length),
    output = new Float32Array(input.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dest = (y * width + x) * 3;
      let rr = 0, gg = 0, bb = 0;
      for (let t = -radius; t <= radius; t++) {
        const src = (y * width + Math.max(0, Math.min(width - 1, x + t))) * 3,
          weight = kernel[t + radius];
        rr += input[src] * weight;
        gg += input[src + 1] * weight;
        bb += input[src + 2] * weight;
      }
      temp[dest] = rr;
      temp[dest + 1] = gg;
      temp[dest + 2] = bb;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dest = (y * width + x) * 3;
      let rr = 0, gg = 0, bb = 0;
      for (let t = -radius; t <= radius; t++) {
        const src = (Math.max(0, Math.min(height - 1, y + t)) * width + x) * 3,
          weight = kernel[t + radius];
        rr += temp[src] * weight;
        gg += temp[src + 1] * weight;
        bb += temp[src + 2] * weight;
      }
      output[dest] = rr;
      output[dest + 1] = gg;
      output[dest + 2] = bb;
    }
  }
  return output;
}

export function prepare(image) {
  const make = (w, h) => new OffscreenCanvas(w, h);
  const small = make(6, 6), mid = make(24, 24), field = make(128, 128);
  for (
    const [canvas, source, n] of [[small, image, 6], [mid, small, 24], [
      field,
      mid,
      128,
    ]]
  ) {
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, n, n);
  }
  const average = make(24, 24), avg = average.getContext("2d");
  avg.drawImage(image, 0, 0, 24, 24);
  const colors = avg.getImageData(0, 0, 24, 24).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < colors.length; i += 4) {
    r += colors[i];
    g += colors[i + 1];
    b += colors[i + 2];
  }
  const lum = (0.2126 * Math.round(r / 576) + 0.7152 * Math.round(g / 576) +
    0.0722 * Math.round(b / 576)) / 255;
  const scrim = Number((0.28 + 0.42 * lum).toFixed(2));
  const w = 480,
    h = 270,
    sampling = make(w, h),
    ctx = sampling.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(field, -0.2475 * w, -0.2475 * h, 1.495 * w, 1.495 * h);
  const raw = ctx.getImageData(0, 0, w, h).data,
    input = new Float32Array(w * h * 3);
  for (let i = 0, j = 0; i < raw.length; i += 4) {
    input[j++] = raw[i];
    input[j++] = raw[i + 1];
    input[j++] = raw[i + 2];
  }
  return { input, scrim };
}

export async function render(
  prepared,
  { softness = 10, depth = 0 } = {},
  progress = () => {},
) {
  if (
    !Number.isFinite(softness) || softness < 0 || softness > 24 ||
    !Number.isFinite(depth) || depth < -0.2 || depth > 0.2
  ) {
    throw new Error("Settings are out of range.");
  }
  const { input } = prepared, w = 480, h = 270;
  const scrim = Math.min(0.9, Math.max(0, prepared.scrim + depth));
  const make = (w, h) => new OffscreenCanvas(w, h);
  progress("Softening colours…");
  const output = gaussianBlur(input, w, h, softness);
  const canvas = make(WIDTH, HEIGHT),
    final = canvas.getContext("2d"),
    pixels = final.createImageData(WIDTH, HEIGHT),
    data = pixels.data;
  let seed = 9321;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
  progress("Finishing in 4K…");
  for (let y = 0; y < HEIGHT; y++) {
    const sy = Math.max(0, Math.min(h - 1, (y + 0.5) * h / HEIGHT - 0.5)),
      y0 = Math.floor(sy),
      y1 = Math.min(h - 1, y0 + 1),
      dy = sy - y0;
    for (let x = 0; x < WIDTH; x++) {
      const sx = Math.max(0, Math.min(w - 1, (x + 0.5) * w / WIDTH - 0.5)),
        x0 = Math.floor(sx),
        x1 = Math.min(w - 1, x0 + 1),
        dx = sx - x0;
      const a = (y0 * w + x0) * 3,
        b = (y0 * w + x1) * 3,
        c = (y1 * w + x0) * 3,
        e = (y1 * w + x1) * 3;
      const distance = Math.hypot(
        ((x + 0.5) / WIDTH - 0.5) / 1.2,
        ((y + 0.5) / HEIGHT - 0.45) / 0.9,
      );
      const vignette = 0.55 * Math.max(0, Math.min(1, (distance - 0.3) / 0.7)),
        factor = (1 - scrim) * (1 - vignette);
      const noise = random() + random() - 1, dest = (y * WIDTH + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const top = output[a + channel] * (1 - dx) + output[b + channel] * dx;
        const bottom = output[c + channel] * (1 - dx) +
          output[e + channel] * dx;
        data[dest + channel] = Math.round(
          (top * (1 - dy) + bottom * dy) * factor + noise,
        );
      }
      data[dest + 3] = 255;
    }
  }
  final.putImageData(pixels, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}
