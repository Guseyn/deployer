/// <reference types="./image-decode.worker.d.ts" />
import {
  decodeImageForPage,
  init_images
} from "./_chunks/chunk-3K6PPDIQ.js";

// src/image-decode.worker.ts
init_images();
var scope = globalThis;
async function answer(data) {
  const { id, bytes } = data;
  try {
    const bitmap = await decodeImageForPage(new Uint8Array(bytes));
    const pixels = bitmap.data.buffer;
    const full = bitmap.full?.buffer;
    scope.postMessage({
      id,
      width: bitmap.width,
      height: bitmap.height,
      naturalWidth: bitmap.naturalWidth,
      naturalHeight: bitmap.naturalHeight,
      data: pixels,
      full
    }, full === void 0 ? [pixels] : [pixels, full]);
  } catch (error) {
    scope.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}
scope.addEventListener("message", (event) => {
  answer(event.data).catch(() => {
  });
});
scope.postMessage({ ready: true });
//# sourceMappingURL=image-decode.worker.js.map
