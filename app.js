import { prepare } from "./processor.js";
const $ = (id) => document.getElementById(id);
const fileInput = $("file"), download = $("download"), status = $("status");
let source, worker, exportBlob, previewURL, timer, generation = 0;
const supported = typeof Worker !== "undefined" &&
  typeof OffscreenCanvas !== "undefined" &&
  typeof createImageBitmap !== "undefined";
function message(text, error = false) {
  status.textContent = text;
  status.hidden = !error;
  status.classList.toggle("error", error);
}
function setBusy(busy) {
  $("busy").hidden = !busy;
  download.disabled = busy || !exportBlob;
}
function cancel() {
  clearTimeout(timer);
  worker?.terminate();
  worker = null;
  generation++;
}
function fail(text) {
  setBusy(false);
  message(text, true);
}
async function processImage() {
  if (!source) return;
  cancel();
  const current = generation;
  exportBlob = null;
  setBusy(true);
  $("busy-label").textContent = "Processing…";
  message("Processing image locally…");
  try {
    // Decode as an HTML image, matching the approved HQ recipe exactly.
    // Only the tiny colour-field extraction runs here; the heavy work stays off-thread.
    const sourceURL = URL.createObjectURL(source);
    let prepared;
    try {
      const image = new Image();
      image.src = sourceURL;
      await image.decode();
      if (current !== generation) return;
      if (image.naturalWidth * image.naturalHeight > 80_000_000) {
        throw new Error("Please use an image smaller than 80 megapixels.");
      }
      prepared = prepare(image);
    } catch (error) {
      if (current === generation) {
        fail(
          error.message.includes("80 megapixels")
            ? error.message
            : "This image could not be decoded. Please try a different file.",
        );
      }
      return;
    } finally {
      URL.revokeObjectURL(sourceURL);
    }
    worker = new Worker(new URL("./worker.js", import.meta.url), {
      type: "module",
    });
    worker.onerror = () => {
      if (current === generation) {
        cancel();
        fail(
          "Processing was interrupted. Please try another image or a current browser.",
        );
      }
    };
    worker.onmessage = async ({ data }) => {
      if (current !== generation) return;
      if (data.status) {
        $("busy-label").textContent = data.status;
        return;
      }
      worker?.terminate();
      worker = null;
      if (data.error) {
        fail(data.error);
        return;
      }
      const url = URL.createObjectURL(data.blob);
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        if (current !== generation) {
          URL.revokeObjectURL(url);
          return;
        }
        const canvas = $("preview");
        canvas.getContext("2d").drawImage(
          image,
          0,
          0,
          canvas.width,
          canvas.height,
        );
        canvas.hidden = false;
        $("upload").hidden = true;
        $("preview-label").textContent = "BACKGROUND PREVIEW";
        if (previewURL) URL.revokeObjectURL(previewURL);
        previewURL = url;
        exportBlob = data.blob;
        setBusy(false);
        message("Ready · 4K PNG with dithering to reduce colour banding.");
      } catch {
        URL.revokeObjectURL(url);
        if (current === generation) {
          fail("Could not display the result. Please try again.");
        }
      }
    };
    worker.postMessage({
      prepared,
      settings: {
        softness: Number($("softness").value),
        depth: Number($("depth").value) / 100,
      },
    }, [prepared.input.buffer]);
  } catch {
    cancel();
    fail(
      "Your browser could not start the image worker. Try a current Chrome, Edge, Firefox or Safari.",
    );
  }
}
function choose(file) {
  if (!file) return;
  if (!supported) {
    fail("This tool needs a current browser with OffscreenCanvas support.");
    return;
  }
  if (!file.type.startsWith("image/")) {
    message("Please choose an image file.", true);
    return;
  }
  if (file.size > 50 * 1024 * 1024) {
    message("Please choose an image smaller than 50 MB.", true);
    return;
  }
  source = file;
  $("filename").textContent = file.name;
  $("filename").title = file.name;
  $("replace").firstChild.textContent = "Change image ";
  processImage();
}
fileInput.addEventListener("change", () => {
  choose(fileInput.files[0]);
  fileInput.value = "";
});
$("replace").addEventListener("click", () => fileInput.click());
for (const name of ["softness", "depth"]) {
  $(name).addEventListener("input", () => {
    const value = Number($(name).value);
    $(`${name}-value`).textContent = name === "depth" && value > 0
      ? `+${value}`
      : String(value);
    if (!source) {
      return;
    }
    cancel();
    exportBlob = null;
    setBusy(true);
    $("busy-label").textContent = "Processing…";
    timer = setTimeout(processImage, 220);
  });
}
$("reset").addEventListener("click", () => {
  $("softness").value = 10;
  $("depth").value = 0;
  $("softness-value").textContent = "10";
  $("depth-value").textContent = "0";
  if (source) processImage();
});
download.addEventListener("click", () => {
  if (!exportBlob) return;
  const url = URL.createObjectURL(exportBlob),
    anchor = document.createElement("a");
  anchor.href = url;
  const name =
    source.name.replace(/\.[^.]*$/, "").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(
      0,
      80,
    ) || "background";
  anchor.download = `${name}-smoothie-4k.png`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
});
let dragDepth = 0;
window.addEventListener("dragover", (event) => {
  event.preventDefault();
});
window.addEventListener("drop", (event) => {
  event.preventDefault();
  dragDepth = 0;
  $("dropzone").classList.remove("dragging");
  choose(event.dataTransfer.files[0]);
});
window.addEventListener("dragenter", (event) => {
  event.preventDefault();
  dragDepth++;
  $("dropzone").classList.add("dragging");
});
window.addEventListener("dragleave", () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    $("dropzone").classList.remove("dragging");
  }
});
if (!supported) {
  fileInput.disabled = true;
  $("replace").disabled = true;
  fail("This tool needs a current browser with OffscreenCanvas support.");
}
