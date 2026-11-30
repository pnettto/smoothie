import { render } from "./processor.js";
self.onmessage = async ({ data: { prepared, settings } }) => {
  try {
    const blob = await render(
      prepared,
      settings,
      (status) => self.postMessage({ status }),
    );
    self.postMessage({ blob });
  } catch (error) {
    self.postMessage({
      error: error.message || "This image could not be processed.",
    });
  }
};
