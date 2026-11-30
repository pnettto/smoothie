const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
const mime = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".svg": "image/svg+xml",
};
const server = http.createServer(async (req, res) => {
  try {
    const requested = new URL(req.url, "http://localhost").pathname;
    const file = path.resolve(
      root,
      "." + (requested === "/" ? "/index.html" : requested),
    );
    if (!file.startsWith(root + "/")) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader(
      "Content-Type",
      mime[path.extname(file)] || "application/octet-stream",
    );
    res.end(await fs.readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const executablePath = process.env.CHROMIUM_PATH ||
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1100 },
      acceptDownloads: true,
    });
    const errors = [], external = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (
        !r.url().startsWith(origin) && !r.url().startsWith("blob:") &&
        !r.url().startsWith("data:")
      ) external.push(r.url());
    });
    await page.goto(origin);
    await page.screenshot({
      path: "/tmp/smoothie-desktop.png",
      fullPage: true,
    });
    assert.equal(await page.locator("#download").isDisabled(), true);
    assert.equal(
      (await page.locator("header").innerText()).replace(/\s/g, ""),
      "ssmoothie.",
    );
    assert.equal(
      await page.locator(".intro, footer, .local, .upload small").count(),
      0,
    );
    assert.equal(await page.locator("#status").isVisible(), false);
    // Unit tests run in the same browser environment as the app.
    await page.evaluate(async () => {
      const { gaussianBlur, render } = await import("./processor.js");
      const input = new Float32Array(9 * 3).fill(42);
      if (gaussianBlur(input, 3, 3, 2).some((x) => Math.abs(x - 42) > .0001)) {
        throw new Error("Blur changed a constant field");
      }
      if (gaussianBlur(input, 3, 3, 0) === input) {
        throw new Error("Zero blur must return independent buffer");
      }
      const impulse = new Float32Array(9 * 3);
      impulse[12] = 100;
      const blur = gaussianBlur(impulse, 3, 3, 1);
      if (Math.abs(blur[3] - blur[9]) > .0001 || blur[12] <= blur[0]) {
        throw new Error("Gaussian symmetry failed");
      }
      for (
        const settings of [{ softness: -1 }, { softness: 25 }, { depth: .3 }, {
          softness: NaN,
        }]
      ) {
        let failed = false;
        try {
          await render(null, settings);
        } catch (e) {
          failed = e.message === "Settings are out of range.";
        }
        if (!failed) throw new Error("Invalid settings accepted");
      }
    });
    const fixture = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 800;
      c.height = 500;
      const x = c.getContext("2d"), g = x.createLinearGradient(0, 0, 800, 500);
      g.addColorStop(0, "#d38240");
      g.addColorStop(.4, "#687a35");
      g.addColorStop(1, "#086b85");
      x.fillStyle = g;
      x.fillRect(0, 0, 800, 500);
      return c.toDataURL().split(",")[1];
    });
    const upload = {
      name: "coastal.png",
      mimeType: "image/png",
      buffer: Buffer.from(fixture, "base64"),
    };
    const ready = () =>
      page.waitForFunction(
        () => !document.getElementById("download").disabled,
        null,
        { timeout: 60000 },
      );
    async function downloadHash() {
      const event = page.waitForEvent("download");
      await page.locator("#download").click();
      const dl = await event;
      const bytes = await fs.readFile(await dl.path());
      assert.equal(bytes.readUInt32BE(16), 3840);
      assert.equal(bytes.readUInt32BE(20), 2160);
      assert.equal(dl.suggestedFilename(), "coastal-smoothie-4k.png");
      return crypto.createHash("sha256").update(bytes).digest("hex");
    }
    await page.locator("#file").setInputFiles(upload);
    await ready();
    const initialHash = await downloadHash();
    await page.screenshot({ path: "/tmp/smoothie-result.png", fullPage: true });
    // Rapid input changes invalidate stale output; last settings win.
    await page.locator("#softness").fill("24");
    await page.locator("#softness").fill("4");
    await page.locator("#depth").fill("12");
    assert.equal(await page.locator("#download").isDisabled(), true);
    await ready();
    assert.notEqual(await downloadHash(), initialHash);
    await page.locator("#reset").click();
    await ready();
    assert.equal(await downloadHash(), initialHash);
    assert.equal(await page.locator("#softness").inputValue(), "10");
    assert.equal(await page.locator("#depth").inputValue(), "0");
    // Invalid and oversized inputs keep the last valid result available.
    await page.locator("#file").setInputFiles({
      name: "no.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not an image"),
    });
    assert.match(
      await page.locator("#status").textContent(),
      /choose an image/i,
    );
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([new Uint8Array(50 * 1024 * 1024 + 1)], "large.png", {
          type: "image/png",
        }),
      );
      const input = document.getElementById("file");
      input.files = transfer.files;
      input.dispatchEvent(new Event("change"));
    });
    assert.match(
      await page.locator("#status").textContent(),
      /smaller than 50 MB/,
    );
    await page.locator("#file").setInputFiles({
      name: "broken.png",
      mimeType: "image/png",
      buffer: Buffer.from("not an image"),
    });
    await page.waitForFunction(() =>
      document.getElementById("status").classList.contains("error") &&
      document.getElementById("busy").hidden
    );
    assert.equal(await page.locator("#download").isDisabled(), true);
    await page.locator("#file").setInputFiles(upload);
    await ready();
    assert.equal(await downloadHash(), initialHash);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page.evaluate(() =>
        document.documentElement.scrollWidth <= innerWidth
      ),
      true,
    );
    await page.screenshot({ path: "/tmp/smoothie-mobile.png", fullPage: true });
    // Comparison with the approved HQ image, when available locally (not checked in).
    if (process.env.HQ_SOURCE && process.env.HQ_REFERENCE) {
      await page.locator("#file").setInputFiles(process.env.HQ_SOURCE);
      await ready();
      const dlEvent = page.waitForEvent("download");
      await page.locator("#download").click();
      const downloaded = await fs.readFile(await (await dlEvent).path());
      const reference = await fs.readFile(process.env.HQ_REFERENCE);
      const diff = await page.evaluate(async ({ a, b }) => {
        const decode = async (base64) => {
          const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          const bitmap = await createImageBitmap(
            new Blob([bytes], { type: "image/png" }),
          );
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height),
            x = canvas.getContext("2d");
          x.drawImage(bitmap, 0, 0);
          bitmap.close();
          return x.getImageData(0, 0, canvas.width, canvas.height).data;
        };
        const x = await decode(a), y = await decode(b);
        let max = 0, sum = 0;
        for (let i = 0; i < x.length; i++) {
          const d = Math.abs(x[i] - y[i]);
          max = Math.max(max, d);
          sum += d;
        }
        return { max, mean: sum / x.length };
      }, { a: downloaded.toString("base64"), b: reference.toString("base64") });
      console.log("HQ reference pixel difference:", diff);
      assert.ok(
        diff.max <= 2 && diff.mean < .1,
        "Default differs from approved HQ recipe",
      );
    }
    const unsupported = await browser.newPage();
    await unsupported.addInitScript(() => {
      window.OffscreenCanvas = undefined;
    });
    await unsupported.goto(origin);
    assert.equal(await unsupported.locator("#file").isDisabled(), true);
    assert.match(
      await unsupported.locator("#status").textContent(),
      /current browser/,
    );
    await unsupported.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log(
      "PASS: smoothing, validation, 4K export, deterministic HQ defaults, controls, cancellation, recovery, mobile layout, privacy.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => server.close());
