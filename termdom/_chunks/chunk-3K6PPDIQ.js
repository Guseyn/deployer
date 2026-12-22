var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/internal/timers.ts
function queueTask(callback) {
  const immediate = globalThis.setImmediate;
  if (immediate === void 0) {
    setTimeout(callback, 0);
  } else {
    immediate(callback);
  }
}
var setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask;
var init_timers = __esm({
  "src/internal/timers.ts"() {
    "use strict";
    setTimeout = globalThis.setTimeout.bind(globalThis);
    clearTimeout = globalThis.clearTimeout.bind(globalThis);
    setInterval = globalThis.setInterval.bind(globalThis);
    clearInterval = globalThis.clearInterval.bind(globalThis);
    queueMicrotask = globalThis.queueMicrotask.bind(globalThis);
  }
});

// src/internal/require.ts
function requireFromSource(id, error) {
  if (!(error instanceof ReferenceError) || typeof __require !== "undefined") {
    throw error;
  }
  requireSource ??= process.getBuiltinModule("node:module").createRequire(import.meta.url);
  return requireSource(id);
}
var requireSource;
var init_require = __esm({
  "src/internal/require.ts"() {
    "use strict";
    requireSource = null;
  }
});

// src/internal/imagecodecs.ts
var imagecodecs_exports = {};
__export(imagecodecs_exports, {
  decodeImage: () => decodeImage,
  deflate: () => deflate,
  encodePNG: () => encodePNG,
  inflate: () => inflate,
  sniffImageType: () => sniffImageType,
  toBase64: () => toBase64
});
function sniffImageType(bytes) {
  if (bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216) {
    return "image/jpeg";
  }
  if (bytes.length >= 6 && bytes[0] === 71 && bytes[1] === 73 && bytes[2] === 70) {
    return "image/gif";
  }
  if (bytes.length >= 2 && bytes[0] === 66 && bytes[1] === 77) {
    return "image/bmp";
  }
  if (bytes.length >= 14 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 14)) === "WEBPVP") {
    return "image/webp";
  }
  return null;
}
async function decodeImage(bytes, deadline = Infinity) {
  switch (sniffImageType(bytes)) {
    case "image/png":
      return await decodePNG(bytes, deadline);
    case "image/jpeg":
      return await decodeJPEG(bytes, deadline);
    case "image/gif":
      return decodeGIF(bytes);
    case "image/bmp":
      return decodeBMP(bytes);
    case "image/webp":
      return await decodeWebP(bytes, deadline);
    default:
      throw new Error("Not a PNG, JPEG, GIF, BMP or WebP image");
  }
}
function readUint32(bytes, offset) {
  return (bytes[offset] << 24 | bytes[offset + 1] << 16 | bytes[offset + 2] << 8 | bytes[offset + 3]) >>> 0;
}
async function inflate(data, limit) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const out = new Uint8Array(limit);
  let length = 0;
  while (length < limit) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    const take = Math.min(value.length, limit - length);
    out.set(value.subarray(0, take), length);
    length += take;
  }
  await reader.cancel().catch(() => {
  });
  return out.subarray(0, length);
}
async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
function getPNGDataSize(width, height, bitsPerPixel, interlaced) {
  const rowSize = (columns) => columns === 0 ? 0 : 1 + Math.ceil(columns * bitsPerPixel / 8);
  if (!interlaced) {
    return height * rowSize(width);
  }
  let size = 0;
  for (const [x0, y0, dx, dy] of ADAM7) {
    const columns = Math.ceil(Math.max(0, width - x0) / dx);
    const rows = Math.ceil(Math.max(0, height - y0) / dy);
    size += rows * rowSize(columns);
  }
  return size;
}
async function decodePNG(bytes, deadline) {
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      throw new Error("Not a PNG image");
    }
  }
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  let paletteAlpha = null;
  let transparent = null;
  const parts = [];
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = readUint32(bytes, offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const start = offset + 8;
    const end = start + length;
    if (end > bytes.length) {
      throw new Error("The PNG data ends inside a chunk");
    }
    const chunk = bytes.subarray(start, end);
    if (type === "IHDR") {
      width = readUint32(chunk, 0);
      height = readUint32(chunk, 4);
      depth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === "PLTE") {
      palette = chunk;
    } else if (type === "tRNS") {
      if (colorType === 3) {
        paletteAlpha = chunk;
      } else if (colorType === 0) {
        transparent = [chunk[0] << 8 | chunk[1]];
      } else if (colorType === 2) {
        transparent = [
          chunk[0] << 8 | chunk[1],
          chunk[2] << 8 | chunk[3],
          chunk[4] << 8 | chunk[5]
        ];
      }
    } else if (type === "IDAT") {
      parts.push(chunk);
    } else if (type === "IEND") {
      break;
    }
    offset = end + 4;
  }
  if (width <= 0 || height <= 0 || parts.length === 0) {
    throw new Error("The PNG image has no header or no data");
  }
  if (colorType === 3 && palette === null) {
    throw new Error("The paletted PNG image has no palette");
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (channels === void 0 || ![1, 2, 4, 8, 16].includes(depth)) {
    throw new Error("The PNG image has an unknown color type or depth");
  }
  checkImageSize(width, height, "PNG");
  let joined = parts[0];
  if (parts.length > 1) {
    joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at2 = 0;
    for (const part of parts) {
      joined.set(part, at2);
      at2 += part.length;
    }
  }
  const bitsPerPixel = channels * depth;
  const raw = await inflate(
    joined,
    getPNGDataSize(width, height, bitsPerPixel, interlace === 1)
  );
  const bitmap = createBitmap(width, height);
  const bytesPerPixel = Math.max(1, bitsPerPixel >> 3);
  const max = (1 << depth) - 1;
  const store = (line, lineWidth, x0, dx, y) => {
    const sample = (index) => {
      if (depth === 8) {
        return line[index];
      }
      if (depth === 16) {
        return line[index * 2] << 8 | line[index * 2 + 1];
      }
      const bit = index * depth;
      return line[bit >> 3] >> 8 - depth - (bit & 7) & max;
    };
    const scale = (value) => depth === 16 ? value / 257 : depth === 8 ? value : value * 255 / max;
    for (let i = 0; i < lineWidth; i++) {
      const out = (y * width + x0 + i * dx) * 4;
      const data = bitmap.data;
      if (colorType === 3) {
        const index = sample(i);
        data[out] = palette[index * 3] ?? 0;
        data[out + 1] = palette[index * 3 + 1] ?? 0;
        data[out + 2] = palette[index * 3 + 2] ?? 0;
        data[out + 3] = paletteAlpha?.[index] ?? 255;
      } else if (colorType === 0 || colorType === 4) {
        const gray = sample(i * channels);
        const value = scale(gray);
        data[out] = data[out + 1] = data[out + 2] = value;
        data[out + 3] = colorType === 4 ? scale(sample(i * channels + 1)) : transparent !== null && gray === transparent[0] ? 0 : 255;
      } else {
        const r = sample(i * channels);
        const g = sample(i * channels + 1);
        const b = sample(i * channels + 2);
        data[out] = scale(r);
        data[out + 1] = scale(g);
        data[out + 2] = scale(b);
        data[out + 3] = colorType === 6 ? scale(sample(i * channels + 3)) : transparent !== null && r === transparent[0] && g === transparent[1] && b === transparent[2] ? 0 : 255;
      }
    }
  };
  let at = 0;
  const pause = createYielder(deadline);
  const unfilter = async (passWidth, passHeight, emit) => {
    const stride = Math.ceil(passWidth * bitsPerPixel / 8);
    let previous = new Uint8Array(stride);
    let current2 = new Uint8Array(stride);
    for (let y = 0; y < passHeight; y++) {
      if (at + 1 + stride > raw.length) {
        throw new Error("The PNG data is shorter than its image");
      }
      const filter = raw[at];
      const line = raw.subarray(at + 1, at + 1 + stride);
      at += 1 + stride;
      for (let i = 0; i < stride; i++) {
        const left = i >= bytesPerPixel ? current2[i - bytesPerPixel] : 0;
        const up = previous[i];
        const upLeft = i >= bytesPerPixel ? previous[i - bytesPerPixel] : 0;
        let value = line[i];
        switch (filter) {
          case 1:
            value += left;
            break;
          case 2:
            value += up;
            break;
          case 3:
            value += left + up >> 1;
            break;
          case 4: {
            const p = left + up - upLeft;
            const pa = Math.abs(p - left);
            const pb = Math.abs(p - up);
            const pc = Math.abs(p - upLeft);
            value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
            break;
          }
        }
        current2[i] = value & 255;
      }
      emit(current2, y);
      [previous, current2] = [current2, previous];
      await pause();
    }
  };
  if (interlace === 1) {
    for (const [x0, y0, dx, dy] of ADAM7) {
      const passWidth = Math.ceil((width - x0) / dx);
      const passHeight = Math.ceil((height - y0) / dy);
      if (passWidth <= 0 || passHeight <= 0) {
        continue;
      }
      await unfilter(
        passWidth,
        passHeight,
        (line, y) => store(line, passWidth, x0, dx, y0 + y * dy)
      );
    }
  } else {
    await unfilter(width, height, (line, y) => store(line, width, 0, 1, y));
  }
  return bitmap;
}
function crc32(bytes, start, end) {
  let crc = 4294967295;
  for (let i = start; i < end; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ crc >>> 8;
  }
  return (crc ^ 4294967295) >>> 0;
}
function toBase64(bytes) {
  const view = new Uint8Array(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength
  );
  if (typeof view.toBase64 === "function") {
    return view.toBase64();
  }
  let out = "";
  for (let at = 0; at < bytes.length; at += 24576) {
    out += btoa(String.fromCharCode(...bytes.subarray(at, at + 24576)));
  }
  return out;
}
function encodePNG(bitmap) {
  const { width, height, data } = bitmap;
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const zlib = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  zlib[0] = 120;
  zlib[1] = 1;
  let at = 2;
  for (let block = 0; block < blocks; block++) {
    const start = block * 65535;
    const size2 = Math.min(65535, raw.length - start);
    zlib[at++] = block === blocks - 1 ? 1 : 0;
    zlib[at++] = size2 & 255;
    zlib[at++] = size2 >> 8;
    zlib[at++] = ~size2 & 255;
    zlib[at++] = ~size2 >> 8 & 255;
    zlib.set(raw.subarray(start, start + size2), at);
    at += size2;
  }
  let a = 1;
  let b = 0;
  for (let i = 0; i < raw.length; i++) {
    a = (a + raw[i]) % 65521;
    b = (b + a) % 65521;
  }
  const adler = (b << 16 | a) >>> 0;
  zlib[at++] = adler >>> 24;
  zlib[at++] = adler >>> 16 & 255;
  zlib[at++] = adler >>> 8 & 255;
  zlib[at++] = adler & 255;
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  const chunks = [
    ["IHDR", header],
    ["IDAT", zlib.subarray(0, at)],
    ["IEND", new Uint8Array(0)]
  ];
  const size = 8 + chunks.reduce((sum, [, body]) => sum + 12 + body.length, 0);
  const out = new Uint8Array(size);
  out.set(PNG_SIGNATURE, 0);
  let offset = 8;
  const outView = new DataView(out.buffer);
  for (const [type, body] of chunks) {
    outView.setUint32(offset, body.length);
    for (let i = 0; i < 4; i++) {
      out[offset + 4 + i] = type.charCodeAt(i);
    }
    out.set(body, offset + 8);
    outView.setUint32(
      offset + 8 + body.length,
      crc32(out, offset + 4, offset + 8 + body.length)
    );
    offset += 12 + body.length;
  }
  return out;
}
function buildHuffmanTable(counts, values) {
  const maxCode = new Int32Array(18).fill(-1);
  const valueOffset = new Int32Array(18);
  const lookup = new Uint16Array(512);
  let code = 0;
  let k = 0;
  for (let length = 1; length <= 16; length++) {
    valueOffset[length] = k - code;
    for (let i = 0; i < counts[length - 1]; i++) {
      if (length <= 9) {
        const shift = 9 - length;
        const first = code << shift;
        for (let j = 0; j < 1 << shift; j++) {
          lookup[first + j] = length << 8 | values[k];
        }
      }
      code++;
      k++;
    }
    maxCode[length] = counts[length - 1] > 0 ? code - 1 : -1;
    code <<= 1;
  }
  maxCode[17] = 2147483647;
  return { maxCode, valueOffset, values, lookup };
}
async function decodeScan(data, offset, frame, components, resetInterval, spectralStart, spectralEnd, successivePrev, successive, pause) {
  const reader = new BitReader(data, offset);
  const progressive = frame.progressive;
  let eobrun = 0;
  let successiveState = 0;
  let successiveValue = 0;
  const decodeBaseline = (component, at) => {
    const t = reader.decode(component.dcTable);
    const diff = t === 0 ? 0 : reader.receiveExtend(t);
    component.pred += diff;
    component.blocks[at] = component.pred;
    let k = 1;
    while (k < 64) {
      const rs = reader.decode(component.acTable);
      const s = rs & 15;
      const r = rs >> 4;
      if (s === 0) {
        if (r < 15) {
          break;
        }
        k += 16;
        continue;
      }
      k += r;
      if (k > 63) {
        break;
      }
      component.blocks[at + ZIGZAG[k]] = reader.receiveExtend(s);
      k++;
    }
  };
  const decodeDCFirst = (component, at) => {
    const t = reader.decode(component.dcTable);
    const diff = t === 0 ? 0 : reader.receiveExtend(t) << successive;
    component.pred += diff;
    component.blocks[at] = component.pred;
  };
  const decodeDCSuccessive = (component, at) => {
    if (reader.bit()) {
      component.blocks[at] |= 1 << successive;
    }
  };
  const decodeACFirst = (component, at) => {
    if (eobrun > 0) {
      eobrun--;
      return;
    }
    let k = spectralStart;
    while (k <= spectralEnd) {
      const rs = reader.decode(component.acTable);
      const s = rs & 15;
      const r = rs >> 4;
      if (s === 0) {
        if (r < 15) {
          eobrun = reader.read(r) + (1 << r) - 1;
          break;
        }
        k += 16;
        continue;
      }
      k += r;
      if (k > 63) {
        break;
      }
      component.blocks[at + ZIGZAG[k]] = reader.receiveExtend(s) * (1 << successive);
      k++;
    }
  };
  const decodeACSuccessive = (component, at) => {
    let k = spectralStart;
    const end = spectralEnd;
    let r = 0;
    while (k <= end) {
      const z = ZIGZAG[k];
      switch (successiveState) {
        case 0: {
          const rs = reader.decode(component.acTable);
          const s = rs & 15;
          r = rs >> 4;
          if (s === 0) {
            if (r < 15) {
              eobrun = reader.read(r) + (1 << r);
              successiveState = 4;
            } else {
              r = 16;
              successiveState = 1;
            }
          } else {
            successiveValue = reader.receiveExtend(s);
            successiveState = r !== 0 ? 2 : 3;
          }
          continue;
        }
        case 1:
        case 2:
          if (component.blocks[at + z]) {
            component.blocks[at + z] += (reader.bit() << successive) * (component.blocks[at + z] >= 0 ? 1 : -1);
          } else {
            r--;
            if (r === 0) {
              successiveState = successiveState === 2 ? 3 : 0;
            }
          }
          break;
        case 3:
          if (component.blocks[at + z]) {
            component.blocks[at + z] += (reader.bit() << successive) * (component.blocks[at + z] >= 0 ? 1 : -1);
          } else {
            component.blocks[at + z] = successiveValue << successive;
            successiveState = 0;
          }
          break;
        case 4:
          if (component.blocks[at + z]) {
            component.blocks[at + z] += (reader.bit() << successive) * (component.blocks[at + z] >= 0 ? 1 : -1);
          }
          break;
      }
      k++;
    }
    if (successiveState === 4) {
      eobrun--;
      if (eobrun === 0) {
        successiveState = 0;
      }
    }
  };
  let decodeBlock;
  if (progressive) {
    decodeBlock = spectralStart === 0 ? successivePrev === 0 ? decodeDCFirst : decodeDCSuccessive : successivePrev === 0 ? decodeACFirst : decodeACSuccessive;
  } else {
    decodeBlock = decodeBaseline;
  }
  const blockOffset = (component, row, col) => 64 * (component.blocksPerLineForMcu * row + col);
  let mcu = 0;
  const total = components.length === 1 ? components[0].blocksPerLine * components[0].blocksPerColumn : frame.mcusPerLine * frame.mcusPerColumn;
  const interval = resetInterval > 0 ? resetInterval : total;
  while (mcu < total) {
    for (const component of components) {
      component.pred = 0;
    }
    eobrun = 0;
    successiveState = 0;
    for (let n = 0; n < interval && mcu < total; n++, mcu++) {
      const turn = (mcu & 63) === 0 ? pause() : void 0;
      if (turn !== void 0) {
        await turn;
      }
      if (components.length === 1) {
        const component = components[0];
        const row = Math.floor(mcu / component.blocksPerLine);
        const col = mcu % component.blocksPerLine;
        decodeBlock(component, blockOffset(component, row, col));
      } else {
        const mcuRow = Math.floor(mcu / frame.mcusPerLine);
        const mcuCol = mcu % frame.mcusPerLine;
        for (const component of components) {
          for (let v = 0; v < component.v; v++) {
            for (let h = 0; h < component.h; h++) {
              decodeBlock(
                component,
                blockOffset(
                  component,
                  mcuRow * component.v + v,
                  mcuCol * component.h + h
                )
              );
            }
          }
        }
      }
    }
    if (mcu < total) {
      reader.restart();
    }
  }
  return reader.end();
}
function inverseDCT(input, at, quant, out, scratch) {
  for (let row = 0; row < 8; row++) {
    const base = at + row * 8;
    let flat = true;
    for (let u = 1; u < 8; u++) {
      if (input[base + u] !== 0) {
        flat = false;
        break;
      }
    }
    if (flat) {
      const coefficient = input[base];
      const sum = coefficient === 0 ? 0 : IDCT_COS[0] * coefficient * quant[row * 8];
      for (let x = 0; x < 8; x++) {
        scratch[row * 8 + x] = sum;
      }
      continue;
    }
    for (let x = 0; x < 8; x++) {
      let sum = 0;
      for (let u = 0; u < 8; u++) {
        const coefficient = input[base + u];
        if (coefficient !== 0) {
          sum += IDCT_COS[x * 8 + u] * coefficient * quant[row * 8 + u];
        }
      }
      scratch[row * 8 + x] = sum;
    }
  }
  for (let x = 0; x < 8; x++) {
    let flat = true;
    for (let v = 1; v < 8; v++) {
      if (scratch[v * 8 + x] !== 0) {
        flat = false;
        break;
      }
    }
    if (flat) {
      const value = IDCT_COS[0] * scratch[x] + 128;
      for (let y = 0; y < 8; y++) {
        out[y * 8 + x] = value;
      }
      continue;
    }
    for (let y = 0; y < 8; y++) {
      let sum = 0;
      for (let v = 0; v < 8; v++) {
        sum += IDCT_COS[y * 8 + v] * scratch[v * 8 + x];
      }
      out[y * 8 + x] = sum + 128;
    }
  }
}
function readQuantTables(data, start, end, tables) {
  let offset = start;
  while (offset < end) {
    const spec = data[offset++];
    const precision = spec >> 4;
    const table = new Uint16Array(64);
    for (let k = 0; k < 64; k++) {
      table[ZIGZAG[k]] = precision === 0 ? data[offset++] : data[offset++] << 8 | data[offset++];
    }
    tables[spec & 15] = table;
  }
}
function readExifOrientation(data, start, end) {
  if (end - start < 14 || String.fromCharCode(...data.subarray(start, start + 4)) !== "Exif") {
    return 1;
  }
  const tiff = start + 6;
  const little = data[tiff] === 73;
  const u16 = (at) => little ? data[at] | data[at + 1] << 8 : data[at] << 8 | data[at + 1];
  const u32 = (at) => little ? (data[at] | data[at + 1] << 8 | data[at + 2] << 16 | data[at + 3] << 24) >>> 0 : readUint32(data, at);
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) {
    return 1;
  }
  const entries = u16(ifd);
  for (let i = 0; i < entries; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) {
      break;
    }
    if (u16(entry) === 274) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}
async function decodeJPEG(data, deadline) {
  const pause = createYielder(deadline);
  const quantTables = [];
  const dcTables = [];
  const acTables = [];
  let frame = null;
  let resetInterval = 0;
  let scans = 0;
  let adobeTransform = -1;
  let jfif = false;
  let orientation = 1;
  let offset = 2;
  while (offset < data.length) {
    if (data[offset] !== 255) {
      offset++;
      continue;
    }
    const marker = data[offset + 1];
    offset += 2;
    if (marker === 217) {
      break;
    }
    if (marker === 255 || marker === 1 || marker >= 208 && marker <= 215) {
      if (marker === 255) {
        offset--;
      }
      continue;
    }
    const length = data[offset] << 8 | data[offset + 1];
    const start = offset + 2;
    const end = offset + length;
    if (end > data.length) {
      throw new Error("The JPEG data ends inside a segment");
    }
    switch (marker) {
      case 224:
        jfif = String.fromCharCode(...data.subarray(start, start + 4)) === "JFIF";
        break;
      case 225:
        orientation = readExifOrientation(data, start, end);
        break;
      case 238:
        if (String.fromCharCode(...data.subarray(start, start + 5)) === "Adobe") {
          adobeTransform = data[start + 11];
        }
        break;
      case 219:
        readQuantTables(data, start, end, quantTables);
        break;
      case 196: {
        let at = start;
        while (at < end) {
          const spec = data[at++];
          const counts = data.subarray(at, at + 16);
          at += 16;
          const total = counts.reduce((sum, count) => sum + count, 0);
          const values = data.subarray(at, at + total);
          at += total;
          (spec >> 4 === 0 ? dcTables : acTables)[spec & 15] = buildHuffmanTable(counts, values);
        }
        break;
      }
      case 221:
        resetInterval = data[start] << 8 | data[start + 1];
        break;
      case 192:
      case 193:
      case 194: {
        if (frame !== null) {
          throw new Error("The JPEG image has more than one frame");
        }
        const height = data[start + 1] << 8 | data[start + 2];
        const width = data[start + 3] << 8 | data[start + 4];
        const count = data[start + 5];
        checkImageSize(width, height, "JPEG");
        if (count < 1 || count > 4) {
          throw new Error("The JPEG image has more than four components");
        }
        const components = [];
        let maxH = 1;
        let maxV = 1;
        for (let i = 0; i < count; i++) {
          const at = start + 6 + i * 3;
          const h = data[at + 1] >> 4 || 1;
          const v = data[at + 1] & 15 || 1;
          if (h > 4 || v > 4) {
            throw new Error("The JPEG image samples a component past four");
          }
          maxH = Math.max(maxH, h);
          maxV = Math.max(maxV, v);
          components.push({
            id: data[at],
            h,
            v,
            quantTable: data[at + 2],
            blocksPerLine: 0,
            blocksPerColumn: 0,
            blocks: new Int16Array(0),
            blocksPerLineForMcu: 0,
            dcTable: null,
            acTable: null,
            pred: 0
          });
        }
        const mcusPerLine = Math.ceil(width / (8 * maxH));
        const mcusPerColumn = Math.ceil(height / (8 * maxV));
        for (const component of components) {
          component.blocksPerLine = Math.ceil(
            Math.ceil(width * component.h / maxH) / 8
          );
          component.blocksPerColumn = Math.ceil(
            Math.ceil(height * component.v / maxV) / 8
          );
          component.blocksPerLineForMcu = mcusPerLine * component.h;
          const blocksPerColumnForMcu = mcusPerColumn * component.v;
          component.blocks = new Int16Array(
            64 * component.blocksPerLineForMcu * blocksPerColumnForMcu
          );
        }
        frame = {
          progressive: marker === 194,
          width,
          height,
          maxH,
          maxV,
          mcusPerLine,
          mcusPerColumn,
          components
        };
        break;
      }
      case 218: {
        if (frame === null) {
          throw new Error("The JPEG scan comes before its frame");
        }
        if (++scans > MAX_JPEG_SCANS) {
          throw new Error(
            `The JPEG image has more than ${MAX_JPEG_SCANS} scans`
          );
        }
        const count = data[start];
        const scanComponents = [];
        for (let i = 0; i < count; i++) {
          const id = data[start + 1 + i * 2];
          const tables = data[start + 2 + i * 2];
          const component = frame.components.find((c) => c.id === id);
          if (component === void 0) {
            throw new Error("The JPEG scan names a component the frame lacks");
          }
          component.dcTable = dcTables[tables >> 4] ?? null;
          component.acTable = acTables[tables & 15] ?? null;
          scanComponents.push(component);
        }
        const at = start + 1 + count * 2;
        offset = await decodeScan(
          data,
          end,
          frame,
          scanComponents,
          resetInterval,
          data[at],
          data[at + 1],
          data[at + 2] >> 4,
          data[at + 2] & 15,
          pause
        );
        continue;
      }
      default:
        if (marker >= 195 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204) {
          throw new Error("The JPEG image uses arithmetic or lossless coding");
        }
    }
    offset = end;
  }
  if (frame === null) {
    throw new Error("The JPEG image has no frame");
  }
  return orient(
    await buildJPEGBitmap(frame, quantTables, adobeTransform, jfif, pause),
    orientation
  );
}
async function buildJPEGBitmap(frame, quantTables, adobeTransform, jfif, pause) {
  const { width, height, components } = frame;
  const planes = [];
  for (const component of components) {
    const planeWidth = component.blocksPerLineForMcu * 8;
    const rows = component.blocks.length / 64 / component.blocksPerLineForMcu * 8;
    const plane = new Uint8ClampedArray(planeWidth * rows);
    const quant = quantTables[component.quantTable];
    if (quant === void 0) {
      throw new Error("The JPEG component names a missing quantization table");
    }
    const out = new Uint8ClampedArray(64);
    const scratch = new Float32Array(64);
    const blocksPerRow = component.blocksPerLineForMcu;
    const blockRows = rows / 8;
    for (let blockRow = 0; blockRow < blockRows; blockRow++) {
      await pause();
      for (let blockCol = 0; blockCol < blocksPerRow; blockCol++) {
        inverseDCT(
          component.blocks,
          64 * (blockRow * blocksPerRow + blockCol),
          quant,
          out,
          scratch
        );
        for (let y = 0; y < 8; y++) {
          plane.set(
            out.subarray(y * 8, y * 8 + 8),
            (blockRow * 8 + y) * planeWidth + blockCol * 8
          );
        }
      }
    }
    planes.push({
      plane,
      planeWidth,
      planeHeight: rows,
      scaleX: component.h / frame.maxH,
      scaleY: component.v / frame.maxV
    });
  }
  const bitmap = createBitmap(width, height);
  const data = bitmap.data;
  const count = components.length;
  const rgb = count === 3 && (adobeTransform === 0 || !jfif && adobeTransform === -1 && components[0].id === 82 && components[1].id === 71 && components[2].id === 66);
  const sample = new Float32Array(4);
  const columns = planes.map(({ planeWidth, scaleX }) => {
    const first = new Int32Array(width);
    const second = new Int32Array(width);
    const weight = new Float64Array(width);
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, (x + 0.5) * scaleX - 0.5);
      const x0 = Math.floor(fx);
      first[x] = x0;
      second[x] = Math.min(x0 + 1, planeWidth - 1);
      weight[x] = fx - x0;
    }
    return { first, second, weight };
  });
  if (count === 3 && !rgb && planes[0].scaleX === 1 && planes[0].scaleY === 1 && planes[1].scaleX === 0.5 && planes[1].scaleY === 0.5 && planes[2].scaleX === 0.5 && planes[2].scaleY === 0.5) {
    const [luma, blue, red] = planes;
    const blueColumns = columns[1];
    const redColumns = columns[2];
    for (let y = 0; y < height; y++) {
      await pause();
      const lumaRow = y * luma.planeWidth;
      const fy = Math.max(0, (y + 0.5) * 0.5 - 0.5);
      const y0 = Math.floor(fy);
      const top = y0 * blue.planeWidth;
      const bottom = Math.min(y0 + 1, blue.planeHeight - 1) * blue.planeWidth;
      const ty = fy - y0;
      const redTop = y0 * red.planeWidth;
      const redBottom = Math.min(y0 + 1, red.planeHeight - 1) * red.planeWidth;
      let out = y * width * 4;
      for (let x = 0; x < width; x++) {
        const x0 = blueColumns.first[x];
        const x1 = blueColumns.second[x];
        const tx = blueColumns.weight[x];
        const Y = luma.plane[lumaRow + x];
        const Cb = Math.fround(
          (blue.plane[top + x0] * (1 - tx) + blue.plane[top + x1] * tx) * (1 - ty) + (blue.plane[bottom + x0] * (1 - tx) + blue.plane[bottom + x1] * tx) * ty
        );
        const rx0 = redColumns.first[x];
        const rx1 = redColumns.second[x];
        const rtx = redColumns.weight[x];
        const Cr = Math.fround(
          (red.plane[redTop + rx0] * (1 - rtx) + red.plane[redTop + rx1] * rtx) * (1 - ty) + (red.plane[redBottom + rx0] * (1 - rtx) + red.plane[redBottom + rx1] * rtx) * ty
        );
        data[out] = Y + 1.402 * (Cr - 128);
        data[out + 1] = Y - 0.344136 * (Cb - 128) - 0.714136 * (Cr - 128);
        data[out + 2] = Y + 1.772 * (Cb - 128);
        data[out + 3] = 255;
        out += 4;
      }
    }
    return bitmap;
  }
  for (let y = 0; y < height; y++) {
    await pause();
    const rowStart = [];
    const rowNext = [];
    const rowWeight = [];
    for (let c = 0; c < count; c++) {
      const { planeWidth, planeHeight, scaleY } = planes[c];
      const fy = Math.max(0, (y + 0.5) * scaleY - 0.5);
      const y0 = Math.floor(fy);
      const y1 = Math.min(y0 + 1, planeHeight - 1);
      rowStart.push(y0 * planeWidth);
      rowNext.push(y1 * planeWidth);
      rowWeight.push(fy - y0);
    }
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < count; c++) {
        const { plane, planeWidth, scaleX, scaleY } = planes[c];
        if (scaleX === 1 && scaleY === 1) {
          sample[c] = plane[y * planeWidth + x];
          continue;
        }
        const { first, second, weight } = columns[c];
        const x0 = first[x];
        const x1 = second[x];
        const tx = weight[x];
        const ty = rowWeight[c];
        const top0 = rowStart[c];
        const bottom0 = rowNext[c];
        const top = plane[top0 + x0] * (1 - tx) + plane[top0 + x1] * tx;
        const bottom = plane[bottom0 + x0] * (1 - tx) + plane[bottom0 + x1] * tx;
        sample[c] = top * (1 - ty) + bottom * ty;
      }
      const out = (y * width + x) * 4;
      if (count === 1) {
        data[out] = data[out + 1] = data[out + 2] = sample[0];
      } else if (count === 3) {
        if (rgb) {
          data[out] = sample[0];
          data[out + 1] = sample[1];
          data[out + 2] = sample[2];
        } else {
          const Y = sample[0];
          const Cb = sample[1];
          const Cr = sample[2];
          data[out] = Y + 1.402 * (Cr - 128);
          data[out + 1] = Y - 0.344136 * (Cb - 128) - 0.714136 * (Cr - 128);
          data[out + 2] = Y + 1.772 * (Cb - 128);
        }
      } else {
        let [c, m, ye] = sample;
        const k = sample[3];
        if (adobeTransform === 2) {
          const Y = c;
          const Cb = m;
          const Cr = ye;
          c = Y + 1.402 * (Cr - 128);
          m = Y - 0.344136 * (Cb - 128) - 0.714136 * (Cr - 128);
          ye = Y + 1.772 * (Cb - 128);
          c = Math.max(0, Math.min(255, c));
          m = Math.max(0, Math.min(255, m));
          ye = Math.max(0, Math.min(255, ye));
        }
        if (adobeTransform === 2) {
          data[out] = (255 - c) * k / 255;
          data[out + 1] = (255 - m) * k / 255;
          data[out + 2] = (255 - ye) * k / 255;
        } else if (adobeTransform !== -1) {
          data[out] = c * k / 255;
          data[out + 1] = m * k / 255;
          data[out + 2] = ye * k / 255;
        } else {
          data[out] = (255 - c) * (255 - k) / 255;
          data[out + 1] = (255 - m) * (255 - k) / 255;
          data[out + 2] = (255 - ye) * (255 - k) / 255;
        }
      }
      data[out + 3] = 255;
    }
  }
  return bitmap;
}
function orient(bitmap, orientation) {
  if (orientation === 1) {
    return bitmap;
  }
  const { width, height, data } = bitmap;
  const turns = orientation >= 5;
  const out = createBitmap(turns ? height : width, turns ? width : height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let tx;
      let ty;
      switch (orientation) {
        case 2:
          tx = width - 1 - x;
          ty = y;
          break;
        case 3:
          tx = width - 1 - x;
          ty = height - 1 - y;
          break;
        case 4:
          tx = x;
          ty = height - 1 - y;
          break;
        case 5:
          tx = y;
          ty = x;
          break;
        case 6:
          tx = height - 1 - y;
          ty = x;
          break;
        case 7:
          tx = height - 1 - y;
          ty = width - 1 - x;
          break;
        default:
          tx = y;
          ty = width - 1 - x;
          break;
      }
      const from = (y * width + x) * 4;
      const to = (ty * out.width + tx) * 4;
      out.data[to] = data[from];
      out.data[to + 1] = data[from + 1];
      out.data[to + 2] = data[from + 2];
      out.data[to + 3] = data[from + 3];
    }
  }
  return out;
}
function decodeGIF(data) {
  const u16 = (at) => data[at] | data[at + 1] << 8;
  const width = u16(6);
  const height = u16(8);
  const packed = data[10];
  let offset = 13;
  let globalTable = null;
  if (packed & 128) {
    const size = 3 * (1 << (packed & 7) + 1);
    globalTable = data.subarray(offset, offset + size);
    offset += size;
  }
  let transparentIndex = -1;
  while (offset < data.length) {
    const block = data[offset++];
    if (block === 59) {
      break;
    }
    if (block === 33) {
      const label = data[offset++];
      if (label === 249 && data[offset] >= 4) {
        if (data[offset + 1] & 1) {
          transparentIndex = data[offset + 4];
        }
      }
      while (data[offset] !== 0 && offset < data.length) {
        offset += data[offset] + 1;
      }
      offset++;
      continue;
    }
    if (block !== 44) {
      throw new Error("The GIF data has an unknown block");
    }
    const left = u16(offset);
    const top = u16(offset + 2);
    const frameWidth = u16(offset + 4);
    const frameHeight = u16(offset + 6);
    const flags = data[offset + 8];
    offset += 9;
    let table = globalTable;
    if (flags & 128) {
      const size = 3 * (1 << (flags & 7) + 1);
      table = data.subarray(offset, offset + size);
      offset += size;
    }
    if (table === null) {
      throw new Error("The GIF image has no color table");
    }
    checkImageSize(frameWidth, frameHeight, "GIF");
    checkImageSize(width || frameWidth, height || frameHeight, "GIF");
    const minCodeSize = data[offset++];
    if (minCodeSize < 2 || minCodeSize > 8) {
      throw new Error("The GIF frame's code size is not 2 to 8 bits");
    }
    const chunks = [];
    let length = 0;
    while (offset < data.length && data[offset] !== 0) {
      const size = data[offset++];
      const chunk = data.subarray(offset, offset + size);
      chunks.push(chunk);
      length += chunk.length;
      offset += size;
    }
    const joined = new Uint8Array(length);
    let at = 0;
    for (const chunk of chunks) {
      joined.set(chunk, at);
      at += chunk.length;
    }
    const indices = decodeLZW(joined, minCodeSize, frameWidth * frameHeight);
    const bitmap = createBitmap(width || frameWidth, height || frameHeight);
    const interlaced = (flags & 64) !== 0;
    const rowOrder = interlaced ? interlacedRows(frameHeight) : null;
    for (let i = 0; i < indices.length; i++) {
      const index = indices[i];
      if (index === transparentIndex) {
        continue;
      }
      const row = Math.floor(i / frameWidth);
      const y = top + (rowOrder ? rowOrder[row] : row);
      const x = left + i % frameWidth;
      if (x >= bitmap.width || y >= bitmap.height) {
        continue;
      }
      const out = (y * bitmap.width + x) * 4;
      bitmap.data[out] = table[index * 3];
      bitmap.data[out + 1] = table[index * 3 + 1];
      bitmap.data[out + 2] = table[index * 3 + 2];
      bitmap.data[out + 3] = 255;
    }
    return bitmap;
  }
  throw new Error("The GIF image has no frame");
}
function interlacedRows(height) {
  const rows = [];
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) {
    for (let y = start; y < height; y += step) {
      rows.push(y);
    }
  }
  return rows;
}
function decodeLZW(data, minCodeSize, count) {
  const out = new Uint8Array(count);
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  let codeSize = minCodeSize + 1;
  let next = clear + 2;
  let previous = -1;
  let first = 0;
  let bitBuffer = 0;
  let bits = 0;
  let at = 0;
  let written = 0;
  for (let i = 0; i < clear; i++) {
    prefix[i] = -1;
    suffix[i] = i;
  }
  while (written < count) {
    while (bits < codeSize) {
      if (at >= data.length) {
        return out;
      }
      bitBuffer |= data[at++] << bits;
      bits += 8;
    }
    const code = bitBuffer & (1 << codeSize) - 1;
    bitBuffer >>= codeSize;
    bits -= codeSize;
    if (code === clear) {
      codeSize = minCodeSize + 1;
      next = clear + 2;
      previous = -1;
      continue;
    }
    if (code === end) {
      break;
    }
    if (code > next || previous === -1 && code >= clear) {
      break;
    }
    let top = 0;
    let current2 = code;
    if (previous === -1) {
      out[written++] = suffix[code];
      first = suffix[code];
      previous = code;
      continue;
    }
    if (code >= next) {
      stack[top++] = first;
      current2 = previous;
    }
    while (current2 >= clear) {
      stack[top++] = suffix[current2];
      current2 = prefix[current2];
    }
    first = suffix[current2];
    stack[top++] = first;
    while (top > 0 && written < count) {
      out[written++] = stack[--top];
    }
    if (next < 4096) {
      prefix[next] = previous;
      suffix[next] = first;
      next++;
      if (next === 1 << codeSize && codeSize < 12) {
        codeSize++;
      }
    }
    previous = code;
  }
  return out;
}
function decodeBMP(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const pixelOffset = view.getUint32(10, true);
  const headerSize = view.getUint32(14, true);
  const width = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const bits = view.getUint16(28, true);
  const compression = headerSize >= 40 ? view.getUint32(30, true) : 0;
  const height = Math.abs(rawHeight);
  const bottomUp = rawHeight > 0;
  checkImageSize(width, height, "BMP");
  const rle = compression === 1 && bits === 8 || compression === 2 && bits === 4;
  if (compression !== 0 && compression !== 3 && !rle) {
    throw new Error("The BMP image uses a compression this decoder lacks");
  }
  let masks = bits === 16 ? [31744, 992, 31, 0] : [16711680, 65280, 255, bits === 32 ? 4278190080 : 0];
  if (compression === 3) {
    masks = [
      view.getUint32(54, true),
      view.getUint32(58, true),
      view.getUint32(62, true),
      headerSize >= 56 ? view.getUint32(66, true) : 0
    ];
  }
  const paletteStart = 14 + headerSize;
  const colors = bits <= 8 ? headerSize >= 40 && view.getUint32(46, true) || 1 << bits : 0;
  const stride = Math.ceil(width * bits / 32) * 4;
  if (!rle && pixelOffset + stride * height > data.length) {
    throw new Error("The BMP image ends before its pixels do");
  }
  const bitmap = createBitmap(width, height);
  const channel = (value, mask) => {
    if (mask === 0) {
      return 255;
    }
    let shift = 0;
    while ((mask >>> shift & 1) === 0) {
      shift++;
    }
    const max = mask >>> shift;
    return Math.round(((value & mask) >>> shift) * 255 / max);
  };
  if (rle) {
    const indices = decodeBMPRunLengths(data, pixelOffset, width, height, bits);
    for (let y = 0; y < height; y++) {
      const row = bottomUp ? height - 1 - y : y;
      for (let x = 0; x < width; x++) {
        const index = indices[row * width + x];
        const out = (y * width + x) * 4;
        const entry = paletteStart + Math.min(index, colors - 1) * 4;
        bitmap.data[out] = data[entry + 2];
        bitmap.data[out + 1] = data[entry + 1];
        bitmap.data[out + 2] = data[entry];
        bitmap.data[out + 3] = 255;
      }
    }
    return bitmap;
  }
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const row = pixelOffset + (bottomUp ? height - 1 - y : y) * stride;
    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4;
      if (bits <= 8) {
        const bit = x * bits;
        const index = data[row + (bit >> 3)] >> 8 - bits - (bit & 7) & (1 << bits) - 1;
        const entry = paletteStart + Math.min(index, colors - 1) * 4;
        bitmap.data[out] = data[entry + 2];
        bitmap.data[out + 1] = data[entry + 1];
        bitmap.data[out + 2] = data[entry];
        bitmap.data[out + 3] = 255;
      } else if (bits === 24) {
        const at = row + x * 3;
        bitmap.data[out] = data[at + 2];
        bitmap.data[out + 1] = data[at + 1];
        bitmap.data[out + 2] = data[at];
        bitmap.data[out + 3] = 255;
      } else {
        const value = bits === 16 ? view.getUint16(row + x * 2, true) : view.getUint32(row + x * 4, true);
        bitmap.data[out] = channel(value, masks[0]);
        bitmap.data[out + 1] = channel(value, masks[1]);
        bitmap.data[out + 2] = channel(value, masks[2]);
        bitmap.data[out + 3] = channel(value, masks[3]);
        if (masks[3] !== 0 && (value & masks[3]) !== 0) {
          anyAlpha = true;
        }
      }
    }
  }
  if (masks[3] !== 0 && !anyAlpha && bits > 8) {
    for (let i = 3; i < bitmap.data.length; i += 4) {
      bitmap.data[i] = 255;
    }
  }
  return bitmap;
}
function decodeBMPRunLengths(data, start, width, height, bits) {
  const indices = new Uint8Array(width * height);
  let x = 0;
  let y = 0;
  let at = start;
  const put = (index) => {
    if (x < width && y < height) {
      indices[y * width + x] = index;
    }
    x++;
  };
  while (at + 1 < data.length && y < height) {
    const count = data[at++];
    const value = data[at++];
    if (count > 0) {
      for (let i = 0; i < count; i++) {
        put(bits === 8 ? value : i % 2 === 0 ? value >> 4 : value & 15);
      }
      continue;
    }
    if (value === 0) {
      x = 0;
      y++;
    } else if (value === 1) {
      break;
    } else if (value === 2) {
      x += data[at++];
      y += data[at++];
    } else {
      const bytes = bits === 8 ? value : Math.ceil(value / 2);
      for (let i = 0; i < value; i++) {
        const byte = data[at + (bits === 8 ? i : i >> 1)];
        put(bits === 8 ? byte : i % 2 === 0 ? byte >> 4 : byte & 15);
      }
      at += bytes + (bytes & 1);
    }
  }
  return indices;
}
function readUint24LE(data, at) {
  return data[at] | data[at + 1] << 8 | data[at + 2] << 16;
}
function readUint32LE(data, at) {
  return (readUint24LE(data, at) | data[at + 3] << 24) >>> 0;
}
function fromBase64(text) {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}
function numbers(text) {
  return text.split(" ").map(Number);
}
async function decodeWebP(data, deadline) {
  const end = Math.min(data.length, 8 + readUint32LE(data, 4));
  return await decodeWebPChunks(data, 12, end, createYielder(deadline));
}
async function decodeWebPChunks(data, start, end, pause, inFrame = false) {
  let alpha = null;
  let canvasWidth = 0;
  let canvasHeight = 0;
  for (let at = start; at + 8 <= end; ) {
    const tag = String.fromCharCode(...data.subarray(at, at + 4));
    const size = readUint32LE(data, at + 4);
    const bodyStart = at + 8;
    const body = data.subarray(bodyStart, bodyStart + size);
    if (body.length < size) {
      throw new Error("The WebP data ends inside a chunk");
    }
    at = bodyStart + size + (size & 1);
    if (inFrame && (tag === "VP8X" || tag === "ANMF")) {
      throw new Error("The WebP frame holds a chunk a frame may not");
    }
    if (tag === "VP8X" && size >= 10) {
      canvasWidth = readUint24LE(body, 4) + 1;
      canvasHeight = readUint24LE(body, 7) + 1;
      checkImageSize(canvasWidth, canvasHeight, "WebP");
    } else if (tag === "ALPH" && size > 0) {
      alpha = body;
    } else if (tag === "VP8L") {
      return await decodeVP8L(body, pause);
    } else if (tag === "VP8 ") {
      const bitmap = await decodeVP8(body, pause);
      if (alpha !== null) {
        const values = await decodeWebPAlpha(
          alpha,
          bitmap.width,
          bitmap.height,
          pause
        );
        for (let i = 0; i < values.length; i++) {
          bitmap.data[i * 4 + 3] = values[i];
        }
      }
      return bitmap;
    } else if (tag === "ANMF" && size >= 16) {
      if (canvasWidth === 0) {
        throw new Error("The animated WebP image has no canvas");
      }
      const left = readUint24LE(body, 0) * 2;
      const top = readUint24LE(body, 3) * 2;
      const frameWidth = readUint24LE(body, 6) + 1;
      const frameHeight = readUint24LE(body, 9) + 1;
      if (left + frameWidth > canvasWidth || top + frameHeight > canvasHeight) {
        throw new Error("The WebP frame lies outside its canvas");
      }
      const frame = await decodeWebPChunks(
        data,
        bodyStart + 16,
        bodyStart + size,
        pause,
        true
      );
      if (frame.width !== frameWidth || frame.height !== frameHeight) {
        throw new Error("The WebP frame is not the size it states");
      }
      const blend = (body[15] & 2) === 0;
      const canvas = createBitmap(canvasWidth, canvasHeight);
      for (let y = 0; y < frame.height; y++) {
        for (let x = 0; x < frame.width; x++) {
          const from = (y * frame.width + x) * 4;
          if (blend && frame.data[from + 3] === 0) {
            continue;
          }
          const to = ((top + y) * canvasWidth + left + x) * 4;
          canvas.data.set(frame.data.subarray(from, from + 4), to);
        }
        await pause();
      }
      return canvas;
    }
  }
  throw new Error("The WebP image has no frame");
}
async function decodeWebPAlpha(chunk, width, height, pause) {
  const method = chunk[0] & 3;
  const filter = chunk[0] >> 2 & 3;
  let alpha;
  if (method === 0) {
    if (chunk.length - 1 < width * height) {
      throw new Error("The WebP alpha ends before its pixels do");
    }
    alpha = chunk.slice(1, 1 + width * height);
  } else if (method === 1) {
    const argb = await decodeVP8LImage(
      new LosslessBits(chunk.subarray(1)),
      width,
      height,
      pause
    );
    alpha = new Uint8Array(argb.length);
    for (let i = 0; i < argb.length; i++) {
      alpha[i] = argb[i] >> 8;
    }
  } else {
    throw new Error("The WebP alpha uses a compression this decoder lacks");
  }
  if (filter === 0) {
    return alpha;
  }
  for (let y = 0; y < height; y++) {
    await pause();
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let predicted;
      if (y === 0) {
        predicted = x === 0 ? 0 : alpha[i - 1];
      } else if (x === 0) {
        predicted = alpha[i - width];
      } else if (filter === 1) {
        predicted = alpha[i - 1];
      } else if (filter === 2) {
        predicted = alpha[i - width];
      } else {
        const value = alpha[i - 1] + alpha[i - width] - alpha[i - width - 1];
        predicted = value < 0 ? 0 : value > 255 ? 255 : value;
      }
      alpha[i] += predicted;
    }
  }
  return alpha;
}
function buildPrefixCode(lengths) {
  const counts = new Int32Array(16);
  let symbols = 0;
  let last = 0;
  let maxLength = 0;
  for (let s = 0; s < lengths.length; s++) {
    if (lengths[s] > 0) {
      counts[lengths[s]]++;
      symbols++;
      last = s;
      maxLength = Math.max(maxLength, lengths[s]);
    }
  }
  if (symbols === 0) {
    throw new Error("The WebP lossless data has an empty prefix code");
  }
  if (symbols === 1) {
    return { table: Int32Array.of(last), rootBits: 0 };
  }
  let space = 1 << 15;
  const next = new Int32Array(16);
  for (let length = 1, code = 0; length < 16; length++) {
    space -= counts[length] << 15 - length;
    code = code + counts[length - 1] << 1;
    next[length] = code;
  }
  if (space !== 0) {
    throw new Error("The WebP lossless data has an incomplete prefix code");
  }
  const rootBits = Math.min(8, maxLength);
  const rootSize = 1 << rootBits;
  const reversed = new Int32Array(lengths.length);
  const subBits = new Int32Array(rootSize);
  for (let s = 0; s < lengths.length; s++) {
    const length = lengths[s];
    if (length === 0) {
      continue;
    }
    let code = next[length]++;
    let reverse = 0;
    for (let i = 0; i < length; i++) {
      reverse = reverse << 1 | code & 1;
      code >>= 1;
    }
    reversed[s] = reverse;
    if (length > rootBits) {
      const low = reverse & rootSize - 1;
      subBits[low] = Math.max(subBits[low], length - rootBits);
    }
  }
  let size = rootSize;
  for (let low = 0; low < rootSize; low++) {
    if (subBits[low] > 0) {
      size += 1 << subBits[low];
    }
  }
  const table = new Int32Array(size);
  for (let low = 0, offset = rootSize; low < rootSize; low++) {
    if (subBits[low] > 0) {
      table[low] = 16 + subBits[low] << 16 | offset;
      offset += 1 << subBits[low];
    }
  }
  for (let s = 0; s < lengths.length; s++) {
    const length = lengths[s];
    if (length === 0) {
      continue;
    }
    const reverse = reversed[s];
    if (length <= rootBits) {
      for (let i = reverse; i < rootSize; i += 1 << length) {
        table[i] = length << 16 | s;
      }
    } else {
      const pointer = table[reverse & rootSize - 1];
      const offset = pointer & 65535;
      const bits = (pointer >>> 16) - 16;
      const step = 1 << length - rootBits;
      for (let i = reverse >>> rootBits; i < 1 << bits; i += step) {
        table[offset + i] = length - rootBits << 16 | s;
      }
    }
  }
  return { table, rootBits };
}
function readSymbol(bits, code) {
  if (bits.count < 15) {
    bits.fill();
  }
  let entry = code.table[bits.value & (1 << code.rootBits) - 1];
  if (entry >>> 16 >= 16) {
    bits.skip(code.rootBits);
    const sub = (entry >>> 16) - 16;
    entry = code.table[(entry & 65535) + (bits.value & (1 << sub) - 1)];
  }
  bits.skip(entry >>> 16);
  return entry & 65535;
}
function readPrefixCode(bits, alphabetSize) {
  const lengths = new Uint8Array(alphabetSize);
  if (bits.read(1)) {
    const count2 = bits.read(1) + 1;
    const symbols = [bits.read(bits.read(1) ? 8 : 1)];
    if (count2 === 2) {
      symbols.push(bits.read(8));
    }
    for (const symbol of symbols) {
      if (symbol >= alphabetSize) {
        throw new Error(
          "The WebP lossless data codes a symbol past its alphabet"
        );
      }
      lengths[symbol] = 1;
    }
    return buildPrefixCode(lengths);
  }
  const lengthLengths = new Uint8Array(19);
  const count = bits.read(4) + 4;
  for (let i = 0; i < count; i++) {
    lengthLengths[CODE_LENGTH_ORDER[i]] = bits.read(3);
  }
  const lengthCode = buildPrefixCode(lengthLengths);
  let limit = alphabetSize;
  if (bits.read(1)) {
    limit = 2 + bits.read(2 + 2 * bits.read(3));
    if (limit > alphabetSize) {
      throw new Error("The WebP lossless data codes more lengths than symbols");
    }
  }
  let previous = 8;
  for (let s = 0; s < alphabetSize && limit-- > 0; ) {
    const length = readSymbol(bits, lengthCode);
    if (length < 16) {
      lengths[s++] = length;
      if (length > 0) {
        previous = length;
      }
      continue;
    }
    const repeat = length === 16 ? 3 + bits.read(2) : length === 17 ? 3 + bits.read(3) : 11 + bits.read(7);
    if (s + repeat > alphabetSize) {
      throw new Error("The WebP lossless data codes more lengths than symbols");
    }
    lengths.fill(length === 16 ? previous : 0, s, s + repeat);
    s += repeat;
  }
  return buildPrefixCode(lengths);
}
function subsample(size, bits) {
  return size + (1 << bits) - 1 >> bits;
}
async function decodeVP8L(data, pause) {
  if (data[0] !== 47) {
    throw new Error("The WebP lossless data has no signature");
  }
  const bits = new LosslessBits(data.subarray(1));
  const width = bits.read(14) + 1;
  const height = bits.read(14) + 1;
  bits.read(1);
  if (bits.read(3) !== 0) {
    throw new Error("The WebP lossless data has an unknown version");
  }
  checkImageSize(width, height, "WebP");
  const argb = await decodeVP8LImage(bits, width, height, pause);
  const bitmap = createBitmap(width, height);
  for (let i = 0, to = 0; i < argb.length; i++, to += 4) {
    const pixel = argb[i];
    bitmap.data[to] = pixel >> 16 & 255;
    bitmap.data[to + 1] = pixel >> 8 & 255;
    bitmap.data[to + 2] = pixel & 255;
    bitmap.data[to + 3] = pixel >>> 24;
    if ((i + 1) % width === 0) {
      await pause();
    }
  }
  return bitmap;
}
async function decodeVP8LImage(bits, width, height, pause) {
  const transforms = [];
  let codedWidth = width;
  while (bits.read(1)) {
    const type = bits.read(2);
    if (transforms.some((transform) => transform.type === type)) {
      throw new Error("The WebP lossless data repeats a transform");
    }
    if (type === 0 || type === 1) {
      const blockBits = bits.read(3) + 2;
      const data = await decodeVP8LPixels(
        bits,
        subsample(codedWidth, blockBits),
        subsample(height, blockBits),
        pause,
        false
      );
      transforms.push({ type, width: codedWidth, bits: blockBits, data });
    } else if (type === 2) {
      transforms.push({ type, width: codedWidth, bits: 0, data: null });
    } else {
      const colors = bits.read(8) + 1;
      const packBits = colors > 16 ? 0 : colors > 4 ? 1 : colors > 2 ? 2 : 3;
      const palette = await decodeVP8LPixels(bits, colors, 1, pause, false);
      const table = new Uint32Array(256);
      table[0] = palette[0];
      for (let i = 1; i < colors; i++) {
        table[i] = addPixels(palette[i], table[i - 1]);
      }
      transforms.push({ type, width: codedWidth, bits: packBits, data: table });
      codedWidth = subsample(codedWidth, packBits);
    }
  }
  let pixels = await decodeVP8LPixels(bits, codedWidth, height, pause, true);
  for (let i = transforms.length - 1; i >= 0; i--) {
    const transform = transforms[i];
    if (transform.type === 0) {
      await inversePredict(pixels, transform, height, pause);
    } else if (transform.type === 1) {
      await inverseCrossColor(pixels, transform, height, pause);
    } else if (transform.type === 2) {
      const rowWidth = transform.width;
      for (let row = 0; row < pixels.length; row += rowWidth) {
        const rowEnd = Math.min(pixels.length, row + rowWidth);
        for (let at = row; at < rowEnd; at++) {
          const pixel = pixels[at];
          const green = pixel >> 8 & 255;
          pixels[at] = pixel & 4278255360 | ((pixel >> 16) + green & 255) << 16 | pixel + green & 255;
        }
        await pause();
      }
    } else {
      pixels = await expandPalette(pixels, transform, height, pause);
    }
  }
  return pixels;
}
function readLZ77Value(bits, prefix) {
  if (prefix < 4) {
    return prefix + 1;
  }
  const extra = prefix - 2 >> 1;
  return (2 + (prefix & 1) << extra) + bits.read(extra) + 1;
}
async function decodeVP8LPixels(bits, width, height, pause, isImage) {
  let cacheBits = 0;
  if (bits.read(1)) {
    cacheBits = bits.read(4);
    if (cacheBits < 1 || cacheBits > 11) {
      throw new Error("The WebP lossless data has a color cache past 11 bits");
    }
  }
  let groupBits = 0;
  let groupWidth = 0;
  let groupImage = null;
  let groupCount = 1;
  if (isImage && bits.read(1)) {
    groupBits = bits.read(3) + 2;
    groupWidth = subsample(width, groupBits);
    groupImage = await decodeVP8LPixels(
      bits,
      groupWidth,
      subsample(height, groupBits),
      pause,
      false
    );
    for (let i = 0; i < groupImage.length; i++) {
      groupImage[i] = groupImage[i] >> 8 & 65535;
      groupCount = Math.max(groupCount, groupImage[i] + 1);
    }
  }
  const used = new Uint8Array(groupCount);
  if (groupImage === null) {
    used[0] = 1;
  } else {
    for (let i = 0; i < groupImage.length; i++) {
      used[groupImage[i]] = 1;
    }
  }
  const cacheSize = cacheBits > 0 ? 1 << cacheBits : 0;
  const groups = [];
  for (let g = 0; g < groupCount; g++) {
    const codes = [
      readPrefixCode(bits, 256 + 24 + cacheSize),
      readPrefixCode(bits, 256),
      readPrefixCode(bits, 256),
      readPrefixCode(bits, 256),
      readPrefixCode(bits, 40)
    ];
    groups.push(used[g] === 1 ? codes : null);
    if (bits.overrun) {
      throw new Error("The WebP data ends inside its image");
    }
    if ((g & 63) === 63) {
      await pause();
    }
  }
  const total = width * height;
  const pixels = new Uint32Array(total);
  const cache = new Uint32Array(cacheSize);
  const cacheShift = 32 - cacheBits;
  let group = groups[0];
  let x = 0;
  let y = 0;
  for (let at = 0; at < total; ) {
    if (groupImage !== null) {
      group = groups[groupImage[(y >> groupBits) * groupWidth + (x >> groupBits)]];
    }
    const start = at;
    const green = readSymbol(bits, group[0]);
    if (green < 256) {
      const red = readSymbol(bits, group[1]);
      const blue = readSymbol(bits, group[2]);
      const alpha = readSymbol(bits, group[3]);
      pixels[at++] = alpha << 24 | red << 16 | green << 8 | blue;
      x++;
    } else if (green < 280) {
      const length = readLZ77Value(bits, green - 256);
      const code = readLZ77Value(bits, readSymbol(bits, group[4]));
      let distance = code - 120;
      if (code <= 120) {
        const near = VP8L_NEAR_DISTANCES[code - 1];
        distance = Math.max(1, (near >> 4) * width + 8 - (near & 15));
      }
      if (distance > at || at + length > total) {
        throw new Error("The WebP lossless data copies from outside its image");
      }
      for (let i = 0; i < length; i++, at++) {
        pixels[at] = pixels[at - distance];
      }
      x += length;
    } else {
      pixels[at++] = cache[green - 280];
      x++;
    }
    if (cacheSize > 0) {
      for (let i = start; i < at; i++) {
        cache[Math.imul(pixels[i], 506832829) >>> cacheShift] = pixels[i];
      }
    }
    if (x >= width) {
      y += Math.floor(x / width);
      x %= width;
      if (bits.overrun) {
        throw new Error("The WebP data ends inside its image");
      }
      await pause();
    }
  }
  return pixels;
}
function addPixels(a, b) {
  return (a & 4278255360) + (b & 4278255360) & 4278255360 | (a & 16711935) + (b & 16711935) & 16711935;
}
function average2(a, b) {
  return (((a ^ b) & 4278124286) >>> 1) + (a & b);
}
function clampChannel(value) {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}
function predictPixel(mode, left, top, topRight, topLeft) {
  switch (mode) {
    case 1:
      return left;
    case 2:
      return top;
    case 3:
      return topRight;
    case 4:
      return topLeft;
    case 5:
      return average2(average2(left, topRight), top);
    case 6:
      return average2(left, topLeft);
    case 7:
      return average2(left, top);
    case 8:
      return average2(topLeft, top);
    case 9:
      return average2(top, topRight);
    case 10:
      return average2(average2(left, topLeft), average2(top, topRight));
    case 11: {
      let toLeft = 0;
      let toTop = 0;
      for (let shift = 0; shift < 32; shift += 8) {
        const corner = topLeft >>> shift & 255;
        toLeft += Math.abs((top >>> shift & 255) - corner);
        toTop += Math.abs((left >>> shift & 255) - corner);
      }
      return toLeft < toTop ? left : top;
    }
    case 12:
    case 13: {
      const a = mode === 12 ? left : average2(left, top);
      let out = 0;
      for (let shift = 0; shift < 32; shift += 8) {
        const ca = a >>> shift & 255;
        const value = mode === 12 ? ca + (top >>> shift & 255) - (topLeft >>> shift & 255) : ca + Math.trunc((ca - (topLeft >>> shift & 255)) / 2);
        out |= clampChannel(value) << shift;
      }
      return out;
    }
    default:
      return 4278190080;
  }
}
async function inversePredict(pixels, { width, bits, data }, height, pause) {
  const modes = data;
  const blocksWide = subsample(width, bits);
  pixels[0] = addPixels(pixels[0], 4278190080);
  for (let x = 1; x < width; x++) {
    pixels[x] = addPixels(pixels[x], pixels[x - 1]);
  }
  for (let y = 1; y < height; y++) {
    const row = y * width;
    const modeRow = (y >> bits) * blocksWide;
    pixels[row] = addPixels(pixels[row], pixels[row - width]);
    for (let x = 1; x < width; x++) {
      const at = row + x;
      const mode = modes[modeRow + (x >> bits)] >> 8 & 15;
      const predicted = predictPixel(
        mode,
        pixels[at - 1],
        pixels[at - width],
        pixels[at - width + 1],
        pixels[at - width - 1]
      );
      pixels[at] = addPixels(pixels[at], predicted);
    }
    await pause();
  }
}
async function inverseCrossColor(pixels, { width, bits, data }, height, pause) {
  const elements = data;
  const blocksWide = subsample(width, bits);
  const signed = (value) => value << 24 >> 24;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const element = elements[(y >> bits) * blocksWide + (x >> bits)];
      const at = y * width + x;
      const pixel = pixels[at];
      const green = signed(pixel >> 8);
      let red = pixel >> 16 & 255;
      let blue = pixel & 255;
      red = red + (signed(element) * green >> 5) & 255;
      blue = blue + (signed(element >> 8) * green >> 5) & 255;
      blue = blue + (signed(element >> 16) * signed(red) >> 5) & 255;
      pixels[at] = pixel & 4278255360 | red << 16 | blue;
    }
    await pause();
  }
}
async function expandPalette(packed, { width, bits, data }, height, pause) {
  const palette = data;
  const packedWidth = subsample(width, bits);
  const indexBits = 8 >> bits;
  const mask = (1 << indexBits) - 1;
  const out = new Uint32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const green = packed[y * packedWidth + (x >> bits)] >> 8 & 255;
      const shift = (x & (1 << bits) - 1) * indexBits;
      out[y * width + x] = palette[green >> shift & mask];
    }
    await pause();
  }
  return out;
}
function readLargeCoefficient(d, probs, p) {
  if (!d.read(probs[p + 3])) {
    return d.read(probs[p + 4]) ? 3 + d.read(probs[p + 5]) : 2;
  }
  if (!d.read(probs[p + 6])) {
    if (!d.read(probs[p + 7])) {
      return 5 + d.read(159);
    }
    return 7 + 2 * d.read(165) + d.read(145);
  }
  const high = d.read(probs[p + 8]);
  const category = 2 * high + d.read(probs[p + 9 + high]);
  let value = 0;
  for (const probability of VP8_CATEGORY_PROBS[category]) {
    value = 2 * value + d.read(probability);
  }
  return value + 3 + (8 << category);
}
function readCoefficients(d, probs, type, context, dc, ac, first, out, at) {
  let n = first;
  let p = ((type * 8 + VP8_BANDS[n]) * 3 + context) * 11;
  while (n < 16) {
    if (!d.read(probs[p])) {
      return n;
    }
    while (!d.read(probs[p + 1])) {
      if (++n === 16) {
        return 16;
      }
      p = (type * 8 + VP8_BANDS[n]) * 33;
    }
    let value = 1;
    let next = 1;
    if (d.read(probs[p + 2])) {
      value = readLargeCoefficient(d, probs, p);
      next = 2;
    }
    if (d.read(128)) {
      value = -value;
    }
    out[at + VP8_ZIGZAG[n]] = value * (n > 0 ? ac : dc);
    n++;
    p = ((type * 8 + VP8_BANDS[n]) * 3 + next) * 11;
  }
  return 16;
}
function inverseWHT(input, out) {
  const tmp = new Int32Array(16);
  for (let i = 0; i < 4; i++) {
    const a0 = input[i] + input[12 + i];
    const a1 = input[4 + i] + input[8 + i];
    const a2 = input[4 + i] - input[8 + i];
    const a3 = input[i] - input[12 + i];
    tmp[i] = a0 + a1;
    tmp[8 + i] = a0 - a1;
    tmp[4 + i] = a3 + a2;
    tmp[12 + i] = a3 - a2;
  }
  for (let i = 0; i < 4; i++) {
    const dc = tmp[i * 4] + 3;
    const a0 = dc + tmp[i * 4 + 3];
    const a1 = tmp[i * 4 + 1] + tmp[i * 4 + 2];
    const a2 = tmp[i * 4 + 1] - tmp[i * 4 + 2];
    const a3 = dc - tmp[i * 4 + 3];
    out[i * 64] = a0 + a1 >> 3;
    out[i * 64 + 16] = a3 + a2 >> 3;
    out[i * 64 + 32] = a0 - a1 >> 3;
    out[i * 64 + 48] = a3 - a2 >> 3;
  }
}
function addInverseDCT(coeffs, at, plane, to, stride) {
  let any = false;
  for (let i = 1; i < 16; i++) {
    if (coeffs[at + i] !== 0) {
      any = true;
      break;
    }
  }
  if (!any) {
    if (coeffs[at] === 0) {
      return;
    }
    const dc = coeffs[at] + 4 >> 3;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const i = to + y * stride + x;
        plane[i] = clampChannel(plane[i] + dc);
      }
    }
    return;
  }
  const tmp = idctTemp;
  for (let i = 0; i < 4; i++) {
    const in0 = coeffs[at + i];
    const in4 = coeffs[at + 4 + i];
    const in8 = coeffs[at + 8 + i];
    const in12 = coeffs[at + 12 + i];
    const a = in0 + in8;
    const b = in0 - in8;
    const c = mul2(in4) - mul1(in12);
    const d = mul1(in4) + mul2(in12);
    tmp[i * 4] = a + d;
    tmp[i * 4 + 1] = b + c;
    tmp[i * 4 + 2] = b - c;
    tmp[i * 4 + 3] = a - d;
  }
  for (let i = 0; i < 4; i++) {
    const dc = tmp[i] + 4;
    const a = dc + tmp[8 + i];
    const b = dc - tmp[8 + i];
    const c = mul2(tmp[4 + i]) - mul1(tmp[12 + i]);
    const d = mul1(tmp[4 + i]) + mul2(tmp[12 + i]);
    const row = to + i * stride;
    plane[row] = clampChannel(plane[row] + (a + d >> 3));
    plane[row + 1] = clampChannel(plane[row + 1] + (b + c >> 3));
    plane[row + 2] = clampChannel(plane[row + 2] + (b - c >> 3));
    plane[row + 3] = clampChannel(plane[row + 3] + (a - d >> 3));
  }
}
function predictBlock(plane, at, stride, size, mode, hasTop, hasLeft) {
  if (mode === 0) {
    let sum = 0;
    let shift = size === 16 ? 3 : 2;
    if (hasTop) {
      for (let x = 0; x < size; x++) {
        sum += plane[at - stride + x];
      }
      shift++;
    }
    if (hasLeft) {
      for (let y = 0; y < size; y++) {
        sum += plane[at + y * stride - 1];
      }
      shift++;
    }
    const value = hasTop || hasLeft ? sum + (1 << shift - 1) >> shift : 128;
    for (let y = 0; y < size; y++) {
      plane.fill(value, at + y * stride, at + y * stride + size);
    }
    return;
  }
  for (let y = 0; y < size; y++) {
    const row = at + y * stride;
    const left = plane[row - 1];
    for (let x = 0; x < size; x++) {
      const top = plane[at - stride + x];
      plane[row + x] = mode === 1 ? top : mode === 2 ? left : clampChannel(left + top - plane[at - stride - 1]);
    }
  }
}
function predictSubblock(plane, at, stride, mode, aboveRight) {
  const e = subblockEdge;
  for (let i = 0; i < 4; i++) {
    e[3 - i] = plane[at + i * stride - 1];
    e[5 + i] = plane[at - stride + i];
    e[9 + i] = plane[aboveRight + i];
  }
  e[4] = plane[at - stride - 1];
  const avg3 = (i) => e[i - 1] + 2 * e[i] + e[i + 1] + 2 >> 2;
  const avg2 = (i) => e[i] + e[i + 1] + 1 >> 1;
  const put = (x, y, value) => {
    plane[at + y * stride + x] = value;
  };
  switch (mode) {
    case 0: {
      let sum = 4;
      for (let i = 0; i < 4; i++) {
        sum += e[i] + e[5 + i];
      }
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          put(x, y, sum >> 3);
        }
      }
      break;
    }
    case 1:
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          put(x, y, clampChannel(e[3 - y] + e[5 + x] - e[4]));
        }
      }
      break;
    case 2:
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          put(x, y, avg3(5 + x));
        }
      }
      break;
    case 3:
      for (let y = 0; y < 4; y++) {
        const value = y === 3 ? e[1] + 3 * e[0] + 2 >> 2 : avg3(3 - y);
        for (let x = 0; x < 4; x++) {
          put(x, y, value);
        }
      }
      break;
    case 4:
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          put(
            x,
            y,
            x + y === 6 ? e[11] + 3 * e[12] + 2 >> 2 : avg3(6 + x + y)
          );
        }
      }
      break;
    case 5:
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          put(x, y, avg3(4 - y + x));
        }
      }
      break;
    case 6:
      put(0, 3, avg3(2));
      put(0, 2, avg3(3));
      put(1, 3, avg3(4));
      put(0, 1, avg3(4));
      put(1, 2, avg2(4));
      put(0, 0, avg2(4));
      put(2, 3, avg3(5));
      put(1, 1, avg3(5));
      put(2, 2, avg2(5));
      put(1, 0, avg2(5));
      put(3, 3, avg3(6));
      put(2, 1, avg3(6));
      put(3, 2, avg2(6));
      put(2, 0, avg2(6));
      put(3, 1, avg3(7));
      put(3, 0, avg2(7));
      break;
    case 7:
      put(0, 0, avg2(5));
      put(0, 1, avg3(6));
      put(0, 2, avg2(6));
      put(1, 0, avg2(6));
      put(1, 1, avg3(7));
      put(0, 3, avg3(7));
      put(1, 2, avg2(7));
      put(2, 0, avg2(7));
      put(2, 1, avg3(8));
      put(1, 3, avg3(8));
      put(2, 2, avg2(8));
      put(3, 0, avg2(8));
      put(3, 1, avg3(9));
      put(2, 3, avg3(9));
      put(3, 2, avg3(10));
      put(3, 3, avg3(11));
      break;
    case 8:
      put(0, 3, avg2(0));
      put(1, 3, avg3(1));
      put(0, 2, avg2(1));
      put(2, 3, avg2(1));
      put(1, 2, avg3(2));
      put(3, 3, avg3(2));
      put(2, 2, avg2(2));
      put(0, 1, avg2(2));
      put(3, 2, avg3(3));
      put(1, 1, avg3(3));
      put(2, 1, avg2(3));
      put(0, 0, avg2(3));
      put(3, 1, avg3(4));
      put(1, 0, avg3(4));
      put(2, 0, avg3(5));
      put(3, 0, avg3(6));
      break;
    default: {
      const l = [e[3], e[2], e[1], e[0]];
      const a2 = (i) => l[i] + l[i + 1] + 1 >> 1;
      const a3 = (i) => l[i - 1] + 2 * l[i] + l[i + 1] + 2 >> 2;
      put(0, 0, a2(0));
      put(1, 0, a3(1));
      put(2, 0, a2(1));
      put(0, 1, a2(1));
      put(3, 0, a3(2));
      put(1, 1, a3(2));
      put(2, 1, a2(2));
      put(0, 2, a2(2));
      put(3, 1, l[2] + 3 * l[3] + 2 >> 2);
      put(1, 2, l[2] + 3 * l[3] + 2 >> 2);
      for (const [x, y] of [[2, 2], [3, 2], [0, 3], [1, 3], [2, 3], [3, 3]]) {
        put(x, y, l[3]);
      }
    }
  }
}
async function decodeVP8(data, pause) {
  if (data.length < 10) {
    throw new Error("The WebP lossy data ends inside its header");
  }
  const frameTag = readUint24LE(data, 0);
  if (frameTag & 1) {
    throw new Error("The WebP lossy data is not a key frame");
  }
  if (data[3] !== 157 || data[4] !== 1 || data[5] !== 42) {
    throw new Error("The WebP lossy data has no start code");
  }
  const width = (data[6] | data[7] << 8) & 16383;
  const height = (data[8] | data[9] << 8) & 16383;
  checkImageSize(width, height, "WebP");
  const firstEnd = 10 + (frameTag >>> 5);
  if (firstEnd > data.length) {
    throw new Error("The WebP lossy data ends inside its first partition");
  }
  const d = new BoolDecoder(data, 10, firstEnd);
  d.literal(2);
  const segmentation = d.read(128) === 1;
  let updateMap = false;
  let absolute = false;
  const segmentQuant = [0, 0, 0, 0];
  const segmentLevel = [0, 0, 0, 0];
  const segmentProbs = [255, 255, 255];
  if (segmentation) {
    updateMap = d.read(128) === 1;
    if (d.read(128)) {
      absolute = d.read(128) === 1;
      for (let s = 0; s < 4; s++) {
        segmentQuant[s] = d.optionalSigned(7);
      }
      for (let s = 0; s < 4; s++) {
        segmentLevel[s] = d.optionalSigned(6);
      }
    }
    if (updateMap) {
      for (let s = 0; s < 3; s++) {
        segmentProbs[s] = d.read(128) ? d.literal(8) : 255;
      }
    }
  }
  const simple = d.read(128) === 1;
  const level = d.literal(6);
  const sharpness = d.literal(3);
  const refDelta = [0, 0, 0, 0];
  const modeDelta = [0, 0, 0, 0];
  const useDeltas = d.read(128) === 1;
  if (useDeltas && d.read(128)) {
    for (let i = 0; i < 4; i++) {
      if (d.read(128)) {
        refDelta[i] = d.signed(6);
      }
    }
    for (let i = 0; i < 4; i++) {
      if (d.read(128)) {
        modeDelta[i] = d.signed(6);
      }
    }
  }
  const filterType = level === 0 ? 0 : simple ? 1 : 2;
  const partitionCount = 1 << d.literal(2);
  const partitions = [];
  let partitionAt = firstEnd + 3 * (partitionCount - 1);
  if (partitionAt > data.length) {
    throw new Error("The WebP lossy data ends inside its partition sizes");
  }
  for (let p = 0; p < partitionCount; p++) {
    const size = p < partitionCount - 1 ? readUint24LE(data, firstEnd + 3 * p) : data.length - partitionAt;
    if (partitionAt + size > data.length) {
      throw new Error("The WebP lossy data ends inside a partition");
    }
    partitions.push(new BoolDecoder(data, partitionAt, partitionAt + size));
    partitionAt += size;
  }
  const baseQuant = d.literal(7);
  const y1DC = d.optionalSigned(4);
  const y2DC = d.optionalSigned(4);
  const y2AC = d.optionalSigned(4);
  const uvDC = d.optionalSigned(4);
  const uvAC = d.optionalSigned(4);
  const segments = [];
  for (let s = 0; s < 4; s++) {
    const q = segmentation ? segmentQuant[s] + (absolute ? 0 : baseQuant) : baseQuant;
    const index = (delta, max = 127) => Math.max(0, Math.min(max, q + delta));
    const filter = [];
    for (let subblocks = 0; subblocks < 2; subblocks++) {
      let strength = segmentation ? segmentLevel[s] + (absolute ? 0 : level) : level;
      if (useDeltas) {
        strength += refDelta[0] + (subblocks ? modeDelta[0] : 0);
      }
      strength = Math.max(0, Math.min(63, strength));
      let interior = strength;
      if (sharpness > 0) {
        interior >>= sharpness > 4 ? 2 : 1;
        interior = Math.min(interior, 9 - sharpness);
      }
      interior = Math.max(1, interior);
      filter.push({
        limit: strength === 0 ? 0 : 2 * strength + interior,
        interior,
        hev: strength >= 40 ? 2 : strength >= 15 ? 1 : 0
      });
    }
    segments.push({
      y1: [VP8_DC_QUANT[index(y1DC)], VP8_AC_QUANT[index(0)]],
      y2: [
        VP8_DC_QUANT[index(y2DC)] * 2,
        Math.max(8, VP8_AC_QUANT[index(y2AC)] * 101581 >> 16)
      ],
      uv: [VP8_DC_QUANT[index(uvDC, 117)], VP8_AC_QUANT[index(uvAC)]],
      filter
    });
  }
  d.read(128);
  const probs = new Uint8Array(VP8_COEFF_PROBS);
  for (let i = 0; i < probs.length; i++) {
    if (d.read(VP8_COEFF_UPDATE_PROBS[i])) {
      probs[i] = d.literal(8);
    }
  }
  const skipProb = d.read(128) ? d.literal(8) : -1;
  const mbWide = width + 15 >> 4;
  const mbHigh = height + 15 >> 4;
  const yStride = mbWide * 16 + 5;
  const uvStride = mbWide * 8 + 1;
  const yPlane = new Uint8Array(yStride * (mbHigh * 16 + 1));
  const uPlane = new Uint8Array(uvStride * (mbHigh * 8 + 1));
  const vPlane = new Uint8Array(uvStride * (mbHigh * 8 + 1));
  for (const [plane, stride] of [
    [yPlane, yStride],
    [uPlane, uvStride],
    [vPlane, uvStride]
  ]) {
    plane.fill(129);
    plane.fill(127, 0, stride);
  }
  const coeffs = new Int16Array(384);
  const y2Coeffs = new Int16Array(16);
  const subModes = new Uint8Array(16);
  const topModes = new Uint8Array(mbWide * 4);
  const leftModes = new Uint8Array(4);
  const topNonZero = new Uint8Array(mbWide * 9);
  const leftNonZero = new Uint8Array(9);
  const filterLimit = new Uint8Array(mbWide * mbHigh);
  const filterInterior = new Uint8Array(mbWide * mbHigh);
  const filterHev = new Uint8Array(mbWide * mbHigh);
  const filterInner = new Uint8Array(mbWide * mbHigh);
  for (let mbY = 0; mbY < mbHigh; mbY++) {
    const tokens = partitions[mbY & partitionCount - 1];
    leftModes.fill(0);
    leftNonZero.fill(0);
    const yRow = (mbY * 16 + 1) * yStride + 1;
    if (mbY > 0) {
      const above = yRow - yStride + mbWide * 16;
      yPlane.fill(yPlane[above - 1], above, above + 4);
    }
    for (let mbX = 0; mbX < mbWide; mbX++) {
      const segment = updateMap ? d.tree(VP8_SEGMENT_TREE, segmentProbs) : 0;
      const skip = skipProb >= 0 ? d.read(skipProb) === 1 : false;
      const yMode = d.tree(VP8_YMODE_TREE, VP8_YMODE_PROBS);
      const subblocks = yMode === 4;
      if (subblocks) {
        for (let y = 0; y < 4; y++) {
          let left = leftModes[y];
          for (let x = 0; x < 4; x++) {
            const above = topModes[mbX * 4 + x];
            left = d.tree(
              VP8_BMODE_TREE,
              VP8_BMODE_PROBS,
              (above * 10 + left) * 9
            );
            subModes[y * 4 + x] = left;
            topModes[mbX * 4 + x] = left;
          }
          leftModes[y] = left;
        }
      } else {
        const mode = VP8_YMODE_AS_BMODE[yMode];
        topModes.fill(mode, mbX * 4, mbX * 4 + 4);
        leftModes.fill(mode);
      }
      const uvMode = d.tree(VP8_UVMODE_TREE, VP8_UVMODE_PROBS);
      const quant = segments[segment];
      const top = mbX * 9;
      coeffs.fill(0);
      let nonZero = false;
      if (skip) {
        topNonZero.fill(0, top, top + 8);
        leftNonZero.fill(0, 0, 8);
        if (!subblocks) {
          topNonZero[top + 8] = 0;
          leftNonZero[8] = 0;
        }
      } else {
        let first = 0;
        let type = 3;
        if (!subblocks) {
          y2Coeffs.fill(0);
          const n = readCoefficients(
            tokens,
            probs,
            1,
            topNonZero[top + 8] + leftNonZero[8],
            quant.y2[0],
            quant.y2[1],
            0,
            y2Coeffs,
            0
          );
          topNonZero[top + 8] = leftNonZero[8] = n > 0 ? 1 : 0;
          if (n > 1) {
            inverseWHT(y2Coeffs, coeffs);
          } else {
            const dc = y2Coeffs[0] + 3 >> 3;
            for (let i = 0; i < 16; i++) {
              coeffs[i * 16] = dc;
            }
          }
          first = 1;
          type = 0;
        }
        for (let y = 0; y < 4; y++) {
          for (let x = 0; x < 4; x++) {
            const n = readCoefficients(
              tokens,
              probs,
              type,
              topNonZero[top + x] + leftNonZero[y],
              quant.y1[0],
              quant.y1[1],
              first,
              coeffs,
              (y * 4 + x) * 16
            );
            topNonZero[top + x] = leftNonZero[y] = n > first ? 1 : 0;
          }
        }
        for (let c = 0; c < 2; c++) {
          for (let y = 0; y < 2; y++) {
            for (let x = 0; x < 2; x++) {
              const t = top + 4 + c * 2 + x;
              const l = 4 + c * 2 + y;
              const n = readCoefficients(
                tokens,
                probs,
                2,
                topNonZero[t] + leftNonZero[l],
                quant.uv[0],
                quant.uv[1],
                0,
                coeffs,
                256 + c * 64 + (y * 2 + x) * 16
              );
              topNonZero[t] = leftNonZero[l] = n > 0 ? 1 : 0;
            }
          }
        }
        nonZero = coeffs.some((value) => value !== 0);
      }
      if (filterType > 0) {
        const at = mbY * mbWide + mbX;
        const filter = quant.filter[subblocks ? 1 : 0];
        filterLimit[at] = filter.limit;
        filterInterior[at] = filter.interior;
        filterHev[at] = filter.hev;
        filterInner[at] = subblocks || nonZero ? 1 : 0;
      }
      const yAt = yRow + mbX * 16;
      if (subblocks) {
        for (let y = 0; y < 4; y++) {
          for (let x = 0; x < 4; x++) {
            const at = yAt + y * 4 * yStride + x * 4;
            const aboveRight = x === 3 && y > 0 ? yAt - yStride + 16 : at - yStride + 4;
            predictSubblock(
              yPlane,
              at,
              yStride,
              subModes[y * 4 + x],
              aboveRight
            );
            addInverseDCT(coeffs, (y * 4 + x) * 16, yPlane, at, yStride);
          }
        }
      } else {
        predictBlock(yPlane, yAt, yStride, 16, yMode, mbY > 0, mbX > 0);
        for (let b = 0; b < 16; b++) {
          const at = yAt + (b >> 2) * 4 * yStride + (b & 3) * 4;
          addInverseDCT(coeffs, b * 16, yPlane, at, yStride);
        }
      }
      const uvAt = (mbY * 8 + 1) * uvStride + 1 + mbX * 8;
      for (let c = 0; c < 2; c++) {
        const plane = c === 0 ? uPlane : vPlane;
        predictBlock(plane, uvAt, uvStride, 8, uvMode, mbY > 0, mbX > 0);
        for (let b = 0; b < 4; b++) {
          const at = uvAt + (b >> 1) * 4 * uvStride + (b & 1) * 4;
          addInverseDCT(coeffs, 256 + c * 64 + b * 16, plane, at, uvStride);
        }
      }
    }
    if (tokensOverrun(partitions) || d.at > d.end + 2) {
      throw new Error("The WebP lossy data ends inside its image");
    }
    await pause();
  }
  if (filterType > 0) {
    for (let mbY = 0; mbY < mbHigh; mbY++) {
      for (let mbX = 0; mbX < mbWide; mbX++) {
        const at = mbY * mbWide + mbX;
        const limit = filterLimit[at];
        if (limit === 0) {
          continue;
        }
        const yAt = (mbY * 16 + 1) * yStride + 1 + mbX * 16;
        const uvAt = (mbY * 8 + 1) * uvStride + 1 + mbX * 8;
        const inner = filterInner[at] === 1;
        if (filterType === 1) {
          filterSimple(yPlane, yAt, yStride, limit, mbX > 0, mbY > 0, inner);
        } else {
          const interior = filterInterior[at];
          const hev = filterHev[at];
          filterNormal(
            yPlane,
            yAt,
            yStride,
            16,
            limit,
            interior,
            hev,
            mbX > 0,
            mbY > 0,
            inner
          );
          filterNormal(
            uPlane,
            uvAt,
            uvStride,
            8,
            limit,
            interior,
            hev,
            mbX > 0,
            mbY > 0,
            inner
          );
          filterNormal(
            vPlane,
            uvAt,
            uvStride,
            8,
            limit,
            interior,
            hev,
            mbX > 0,
            mbY > 0,
            inner
          );
        }
      }
      await pause();
    }
  }
  const bitmap = createBitmap(width, height);
  upsampleYUV(bitmap, yPlane, yStride, uPlane, vPlane, uvStride);
  return bitmap;
}
function tokensOverrun(partitions) {
  return partitions.some((partition) => partition.at > partition.end + 2);
}
function needsFilter(p, at, step, limit) {
  return 4 * Math.abs(p[at - step] - p[at]) + Math.abs(p[at - 2 * step] - p[at + step]) <= limit;
}
function clampSigned(value, low, high) {
  return value < low ? low : value > high ? high : value;
}
function filterCommon(p, at, step, useOuter) {
  const p1 = p[at - 2 * step];
  const p0 = p[at - step];
  const q0 = p[at];
  const q1 = p[at + step];
  const a = 3 * (q0 - p0) + (useOuter ? clampSigned(p1 - q1, -128, 127) : 0);
  const a1 = clampSigned(a + 4 >> 3, -16, 15);
  const a2 = clampSigned(a + 3 >> 3, -16, 15);
  p[at - step] = clampChannel(p0 + a2);
  p[at] = clampChannel(q0 - a1);
  return a1;
}
function filterSimple(p, at, stride, limit, hasLeft, hasTop, inner) {
  if (hasLeft) {
    filterSimpleEdge(p, at, 1, stride, limit + 4);
  }
  if (inner) {
    for (let x = 4; x < 16; x += 4) {
      filterSimpleEdge(p, at + x, 1, stride, limit);
    }
  }
  if (hasTop) {
    filterSimpleEdge(p, at, stride, 1, limit + 4);
  }
  if (inner) {
    for (let y = 4; y < 16; y += 4) {
      filterSimpleEdge(p, at + y * stride, stride, 1, limit);
    }
  }
}
function filterSimpleEdge(p, start, step, along, limit) {
  for (let i = 0; i < 16; i++) {
    const at = start + i * along;
    if (needsFilter(p, at, step, 2 * limit + 1)) {
      filterCommon(p, at, step, true);
    }
  }
}
function filterNormal(p, at, stride, size, limit, interior, hev, hasLeft, hasTop, inner) {
  if (hasLeft) {
    filterNormalEdge(p, at, 1, stride, size, limit + 4, interior, hev, true);
  }
  if (inner) {
    for (let x = 4; x < size; x += 4) {
      filterNormalEdge(p, at + x, 1, stride, size, limit, interior, hev, false);
    }
  }
  if (hasTop) {
    filterNormalEdge(p, at, stride, 1, size, limit + 4, interior, hev, true);
  }
  if (inner) {
    for (let y = 4; y < size; y += 4) {
      filterNormalEdge(
        p,
        at + y * stride,
        stride,
        1,
        size,
        limit,
        interior,
        hev,
        false
      );
    }
  }
}
function filterNormalEdge(p, start, step, along, size, limit, interior, hevThreshold, isMacroblock) {
  const t = 2 * limit + 1;
  for (let i = 0; i < size; i++) {
    const q = start + i * along;
    const p3 = p[q - 4 * step];
    const p2 = p[q - 3 * step];
    const p1 = p[q - 2 * step];
    const p0 = p[q - step];
    const q0 = p[q];
    const q1 = p[q + step];
    const q2 = p[q + 2 * step];
    const q3 = p[q + 3 * step];
    if (4 * Math.abs(p0 - q0) + Math.abs(p1 - q1) > t || Math.abs(p3 - p2) > interior || Math.abs(p2 - p1) > interior || Math.abs(p1 - p0) > interior || Math.abs(q3 - q2) > interior || Math.abs(q2 - q1) > interior || Math.abs(q1 - q0) > interior) {
      continue;
    }
    if (Math.abs(p1 - p0) > hevThreshold || Math.abs(q1 - q0) > hevThreshold) {
      filterCommon(p, q, step, true);
    } else if (isMacroblock) {
      const a = clampSigned(
        3 * (q0 - p0) + clampSigned(p1 - q1, -128, 127),
        -128,
        127
      );
      const a1 = 27 * a + 63 >> 7;
      const a2 = 18 * a + 63 >> 7;
      const a3 = 9 * a + 63 >> 7;
      p[q - 3 * step] = clampChannel(p2 + a3);
      p[q - 2 * step] = clampChannel(p1 + a2);
      p[q - step] = clampChannel(p0 + a1);
      p[q] = clampChannel(q0 - a1);
      p[q + step] = clampChannel(q1 - a2);
      p[q + 2 * step] = clampChannel(q2 - a3);
    } else {
      const a1 = filterCommon(p, q, step, false);
      const a3 = a1 + 1 >> 1;
      p[q - 2 * step] = clampChannel(p1 + a3);
      p[q + step] = clampChannel(q1 - a3);
    }
  }
}
function putYUV(out, to, y, u, v) {
  const luma = y * 19077 >> 8;
  out[to] = luma + (v * 26149 >> 8) - 14234 >> 6;
  out[to + 1] = luma - (u * 6419 >> 8) - (v * 13320 >> 8) + 8708 >> 6;
  out[to + 2] = luma + (u * 33050 >> 8) - 17685 >> 6;
  out[to + 3] = 255;
}
function upsampleYUV(bitmap, yPlane, yStride, uPlane, vPlane, uvStride) {
  const { width, height, data } = bitmap;
  const chromaHeight = height + 1 >> 1;
  const u = new Uint8Array(width);
  const v = new Uint8Array(width);
  for (let y = 0; y < height; y++) {
    const k = y + 1 >> 1;
    let near = k;
    let far = k - 1;
    if (y === 0) {
      near = far = 0;
    } else if (y & 1) {
      near = k - 1;
      far = Math.min(k, chromaHeight - 1);
    }
    const nearAt = (near + 1) * uvStride + 1;
    const farAt = (far + 1) * uvStride + 1;
    upsampleRow(uPlane, nearAt, farAt, u);
    upsampleRow(vPlane, nearAt, farAt, v);
    const yAt = (y + 1) * yStride + 1;
    for (let x = 0, to = y * width * 4; x < width; x++, to += 4) {
      putYUV(data, to, yPlane[yAt + x], u[x], v[x]);
    }
  }
}
function upsampleRow(plane, nearAt, farAt, out) {
  const width = out.length;
  out[0] = 3 * plane[nearAt] + plane[farAt] + 2 >> 2;
  for (let c = 1; 2 * c - 1 < width; c++) {
    const tl = plane[nearAt + c - 1];
    const l = plane[farAt + c - 1];
    if (2 * c === width) {
      out[2 * c - 1] = 3 * tl + l + 2 >> 2;
      break;
    }
    const t = plane[nearAt + c];
    const r = plane[farAt + c];
    const average = tl + t + l + r + 8;
    out[2 * c - 1] = (average + 2 * (t + l) >> 3) + tl >> 1;
    if (2 * c < width) {
      out[2 * c] = (average + 2 * (tl + r) >> 3) + t >> 1;
    }
  }
}
var PNG_SIGNATURE, ADAM7, CRC_TABLE, MAX_JPEG_SCANS, ZIGZAG, BitReader, IDCT_COS, LosslessBits, CODE_LENGTH_ORDER, VP8L_NEAR_DISTANCES, BoolDecoder, VP8_DC_QUANT, VP8_AC_QUANT, VP8_BMODE_PROBS, VP8_COEFF_PROBS, VP8_COEFF_UPDATE_PROBS, VP8_ZIGZAG, VP8_BANDS, VP8_BMODE_TREE, VP8_YMODE_TREE, VP8_YMODE_PROBS, VP8_UVMODE_TREE, VP8_UVMODE_PROBS, VP8_YMODE_AS_BMODE, VP8_SEGMENT_TREE, VP8_CATEGORY_PROBS, mul1, mul2, idctTemp, subblockEdge;
var init_imagecodecs = __esm({
  "src/internal/imagecodecs.ts"() {
    "use strict";
    init_images();
    PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
    ADAM7 = [
      [0, 0, 8, 8],
      [4, 0, 8, 8],
      [0, 4, 4, 8],
      [2, 0, 4, 4],
      [0, 2, 2, 4],
      [1, 0, 2, 2],
      [0, 1, 1, 2]
    ];
    CRC_TABLE = (() => {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
          c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
        }
        table[n] = c >>> 0;
      }
      return table;
    })();
    MAX_JPEG_SCANS = 500;
    ZIGZAG = new Int32Array([
      0,
      1,
      8,
      16,
      9,
      2,
      3,
      10,
      17,
      24,
      32,
      25,
      18,
      11,
      4,
      5,
      12,
      19,
      26,
      33,
      40,
      48,
      41,
      34,
      27,
      20,
      13,
      6,
      7,
      14,
      21,
      28,
      35,
      42,
      49,
      56,
      57,
      50,
      43,
      36,
      29,
      22,
      15,
      23,
      30,
      37,
      44,
      51,
      58,
      59,
      52,
      45,
      38,
      31,
      39,
      46,
      53,
      60,
      61,
      54,
      47,
      55,
      62,
      63
    ]);
    BitReader = class {
      data;
      offset;
      buffer;
      bits;
      // A marker was met, and zeros are read past it, as T.81 F.2.2.5 says.
      marker;
      constructor(data, offset) {
        this.data = data;
        this.offset = offset;
        this.buffer = 0;
        this.bits = 0;
        this.marker = false;
      }
      fill() {
        while (this.bits <= 24) {
          let byte = 0;
          if (!this.marker && this.offset < this.data.length) {
            byte = this.data[this.offset];
            if (byte === 255) {
              const next = this.data[this.offset + 1];
              if (next === 0) {
                this.offset += 2;
              } else {
                this.marker = true;
                byte = 0;
              }
            } else {
              this.offset++;
            }
          }
          this.buffer = this.buffer << 8 | byte;
          this.bits += 8;
        }
      }
      peek(count) {
        if (this.bits < count) {
          this.fill();
        }
        return this.buffer >>> this.bits - count & (1 << count) - 1;
      }
      skip(count) {
        this.bits -= count;
      }
      read(count) {
        if (count === 0) {
          return 0;
        }
        const value = this.peek(count);
        this.skip(count);
        return value;
      }
      bit() {
        return this.read(1);
      }
      decode(table) {
        const entry = table.lookup[this.peek(9)];
        if (entry !== 0) {
          this.skip(entry >> 8);
          return entry & 255;
        }
        let code = this.read(10);
        let length = 10;
        while (code > table.maxCode[length]) {
          code = code << 1 | this.bit();
          length++;
          if (length > 16) {
            throw new Error("The JPEG data has a code no table holds");
          }
        }
        return table.values[code + table.valueOffset[length]];
      }
      // A magnitude category's bits, sign extended (T.81 F.2.2.1).
      receiveExtend(length) {
        if (length === 0) {
          return 0;
        }
        const value = this.read(length);
        return value < 1 << length - 1 ? value - (1 << length) + 1 : value;
      }
      // Back to byte alignment, past a restart marker if one is next.
      restart() {
        this.buffer = 0;
        this.bits = 0;
        this.marker = false;
        const data = this.data;
        while (this.offset < data.length) {
          if (data[this.offset] === 255 && data[this.offset + 1] >= 208 && data[this.offset + 1] <= 215) {
            this.offset += 2;
            return;
          }
          if (data[this.offset] === 255 && data[this.offset + 1] !== 0) {
            return;
          }
          this.offset++;
        }
      }
      // Where the next marker starts, once the scan is done.
      end() {
        let offset = this.offset;
        while (offset < this.data.length && !(this.data[offset] === 255 && this.data[offset + 1] !== 0 && !(this.data[offset + 1] >= 208 && this.data[offset + 1] <= 215))) {
          offset++;
        }
        return offset;
      }
    };
    IDCT_COS = (() => {
      const table = new Float32Array(64);
      for (let x = 0; x < 8; x++) {
        for (let u = 0; u < 8; u++) {
          const c = u === 0 ? Math.SQRT1_2 : 1;
          table[x * 8 + u] = c * Math.cos((2 * x + 1) * u * Math.PI / 16) / 2;
        }
      }
      return table;
    })();
    LosslessBits = class {
      value;
      count;
      at;
      data;
      constructor(data) {
        this.value = 0;
        this.count = 0;
        this.at = 0;
        this.data = data;
      }
      // Past the end, reading yields zeros; a decode checks this now and then.
      get overrun() {
        return this.at - (this.count >> 3) > this.data.length;
      }
      fill() {
        while (this.count <= 24) {
          const byte = this.at < this.data.length ? this.data[this.at] : 0;
          this.at++;
          this.value = (this.value | byte << this.count) >>> 0;
          this.count += 8;
        }
      }
      skip(n) {
        this.value >>>= n;
        this.count -= n;
      }
      read(n) {
        if (this.count < n) {
          this.fill();
        }
        const value = this.value & (1 << n) - 1;
        this.skip(n);
        return value;
      }
    };
    CODE_LENGTH_ORDER = numbers("17 18 0 1 2 3 4 5 16 6 7 8 9 10 11 12 13 14 15");
    VP8L_NEAR_DISTANCES = new Uint8Array(
      numbers(
        "24 7 23 25 40 6 39 41 22 26 38 42 56 5 55 57 21 27 54 58 37 43 72 4 71 73 20 28 53 59 70 74 36 44 88 69 75 52 60 3 87 89 19 29 86 90 35 45 68 76 85 91 51 61 104 2 103 105 18 30 102 106 34 46 84 92 67 77 101 107 50 62 120 1 119 121 83 93 17 31 100 108 66 78 118 122 33 47 117 123 49 63 99 109 82 94 0 116 124 65 79 16 32 98 110 48 115 125 81 95 64 114 126 97 111 80 113 127 96 112"
      )
    );
    BoolDecoder = class {
      value;
      range;
      bits;
      at;
      data;
      end;
      constructor(data, start, end) {
        this.value = 0;
        this.range = 254;
        this.bits = -8;
        this.data = data;
        this.at = start;
        this.end = end;
      }
      load() {
        const { data, at, end } = this;
        const high = at < end ? data[at] : 0;
        const low = at + 1 < end ? data[at + 1] : 0;
        this.value = this.value << 16 | high << 8 | low;
        this.at = at + 2;
        this.bits += 16;
      }
      read(probability) {
        if (this.bits < 0) {
          this.load();
        }
        const bits = this.bits;
        let range = this.range;
        const split = range * probability >> 8;
        let bit = 0;
        if (this.value >>> bits > split) {
          bit = 1;
          range -= split;
          this.value -= split + 1 << bits;
        } else {
          range = split + 1;
        }
        const shift = Math.clz32(range) - 24;
        this.range = (range << shift) - 1;
        this.bits = bits - shift;
        return bit;
      }
      literal(bits) {
        let value = 0;
        while (bits-- > 0) {
          value = value << 1 | this.read(128);
        }
        return value;
      }
      signed(bits) {
        const value = this.literal(bits);
        return this.read(128) ? -value : value;
      }
      optionalSigned(bits) {
        return this.read(128) ? this.signed(bits) : 0;
      }
      // RFC 6386's treed_read.
      tree(tree, probabilities, offset = 0) {
        let i = 0;
        while ((i = tree[i + this.read(probabilities[offset + (i >> 1)])]) > 0) ;
        return -i;
      }
    };
    VP8_DC_QUANT = new Uint16Array(
      numbers(
        "4 5 6 7 8 9 10 10 11 12 13 14 15 16 17 17 18 19 20 20 21 21 22 22 23 23 24 25 25 26 27 28 29 30 31 32 33 34 35 36 37 37 38 39 40 41 42 43 44 45 46 46 47 48 49 50 51 52 53 54 55 56 57 58 59 60 61 62 63 64 65 66 67 68 69 70 71 72 73 74 75 76 76 77 78 79 80 81 82 83 84 85 86 87 88 89 91 93 95 96 98 100 101 102 104 106 108 110 112 114 116 118 122 124 126 128 130 132 134 136 138 140 143 145 148 151 154 157"
      )
    );
    VP8_AC_QUANT = new Uint16Array(
      numbers(
        "4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 60 62 64 66 68 70 72 74 76 78 80 82 84 86 88 90 92 94 96 98 100 102 104 106 108 110 112 114 116 119 122 125 128 131 134 137 140 143 146 149 152 155 158 161 164 167 170 173 177 181 185 189 193 197 201 205 209 213 217 221 225 229 234 239 245 249 254 259 264 269 274 279 284"
      )
    );
    VP8_BMODE_PROBS = fromBase64(
      "53gwWXNxeJhwmLNAfqp2LkZfr0WPUFVSSJtnODoKq9q9EQ2YkEcKJqvVkCIachoRoyzDFQqteRhQwxo+LEBVqi43E4igIc5HPxQIcnLQDAniUSgLYLZUHRAkhrdZiWJlaqWUSLtkgp1vIEtQQmanY0o+KOqAKTUJsvGNGghraE8MG9n/VxEHSisakkmmMRedQSZpoDM0H3OAV0RHLHIzD7oXLykObra3FRHCQi0ZZsW9FxIWWFiTliouLcTNK2G3dVUmI7M9JzXIVxoVK+irOCIzaHJmHV1NazYgGjMBUSsfJxxVqzqlWmJAIhZ0zhciK6ZJRBlqFkCrJOFyIhMVZoS8EEx8PhJOX1U5MjAzwWUjn9dvWS5vPJQfrNvkFRJvcHFNVbP/JnhyKCoBxPXRChltZFAIK5oBMxpHWCsdjKbVJSuaPT8em0MtRAHRjk5OEP+AIsWrKSgFZtO3BAHdMzIRqNHAFxlSfWIqWGhVda9SX1Q1WYBkcWUtS097LzOAUasBOREFR2Y5NSkxcxUCCmb/phcGJiENeTlJGgFVKQpDik1uWi9yZR0QClWAZcQaORIKZmbVIhQrdRQPJKOARAEaih8kqxumJizlQ1c6qVJzGjuzPztatDumXUmaKCgVdI/RIievOS4WGIABNhElLw8QtyLfMS23LhEhtwZiDyC3QSBJcxyAF4DNKAMJczPAEgbfVyUJcztNQBUvaDcs2gk2NYLiQFpGzSgpFxo5NjlwuAUpJqbVHiIahZh0CiCGSyAMM8D/oCszJxM13RpyIEn/HwlB6gIPAXZJWB8jQ2ZVN7pVOBUXbzvNLSXANyZGfElmASJiZj1HJSI1H/PARTxHJkl3HN4lRC2AIgEvC/WrPhETRpJVNz5GSw8JCUD/uHcQJSslmmSjVaABPwlciBxAIMlVVgYcBUD/GfgBOAgRhIn/N3SAOg8UUoc5GnkopDIfiZqFGSPaM2csg4N7HwaeVihAh5TgLbeAFhoRg/CaDgHRUwwNNsD/RC8cLRAVW0DeBwHFOBUnmzyKF2bVVRpVVYCAIJKrEgsHP5CrBAT2IxsKkq6rDBqAvlAjY7RQfjYtVX4vV7AzKRQgZUuAi3aSdIBVOCkPsOxVJQk+kiQTHqv/YRsURx4Rd3b/ERKKZSY8ijdGKxqOii09PtsBUbxAICkUdZeOFBWjcBMMPcOAMAQY"
    );
    VP8_COEFF_PROBS = fromBase64(
      "gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA/Yj+/+TbgICAgIC9gfL/49X/24CAgGp+4/zW0f//gICAAWL4/+zi//+AgIC1he7+3er/moCAgE6GyvfGtP/bgICAAbn5//P/gICAgIC4lvf/7OCAgICAgE1u2P/s5oCAgICAAWX7//H/gICAgICqi/H87NH//4CAgCV0xPPk////gICAAcz+//X/gICAgIDPoPr/7oCAgICAgGZn5//Tq4CAgICAAZj8//D/gICAgICxh/P/6uGAgICAgFCB0//C4ICAgICAAQH/gICAgICAgID2Af+AgICAgICAgP+AgICAgICAgICAxiPt38G7oqCRmz6DLcbdrLDcnfzdAUQvktCVp92i/9+AAZXx/93g//+AgIC4jer93tz/x4CAgFFjtfKwvvnK//+AAYHo/dbF8sT//4BjedL6ycb/yoCAgBdbo/Kqu/fS//+AAcj2/+r/gICAgIBtsvH/5/X//4CAgCyCyf3NwP//gICAAYTv+9vR/6WAgIBeiOH72r7//4CAgBZkrvW6of/HgICAAbb5/+jrgICAgIB8j/H/4+qAgICAgCNNtfvB0//NgICAAZ33/+zn//+AgIB5jev/4eP//4CAgC1jvPvD2f/ggICAAQH7/9X/gICAgIDLAfj//4CAgICAgIkBsf/g/4CAgICA/Qn4+8/Q/8CAgICvDeDzwbn5xv//gEkRq92hs+yn/+qAAV/3/dS3//+AgIDvWvT609H//4CAgJtNw/i8w///gICAARjv+9rb/82AgIDJM9v/xLqAgICAgEUuvu/J2v/kgICAAb/7//+AgICAgIDfpfn/1f+AgICAgI18+P//gICAgICAARD4//+AgICAgIC+JOb/7P+AgICAgJUB/4CAgICAgICAAeL/gICAgICAgID3wP+AgICAgICAgPCA/4CAgICAgICAAYb8//+AgICAgIDVPvr//4CAgICAgDdd/4CAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAyhjV67q/3KDwr/9+Jrboqbjkrv+7gD0uituXsvCq/9iAAXDm+se/95///4CmbeT809f/roCAgCdNouistPWy//+AATTc9sbH+dz//4B8Sr/zt8H63f//gBhHgtuaqvO2//+AAbbh+dvw/+CAgICVluL82M3/q4CAgBxsqvK3wv7f//+AAVHm/MzL/8CAgIB7ZtH3vMT/6YCAgBRfmfOkrf/LgICAAd74/9jVgICAgICor/b8683//4CAgC901//T1P//gICAAXns/dTW//+AgICNVNX8ycr/24CAgCpQoPCiuf/NgICAAQH/gICAgICAgID0Af+AgICAgICAgO4B/4CAgICAgICA"
    );
    VP8_COEFF_UPDATE_PROBS = fromBase64(
      "////////////////////////////////////////////sPb////////////f8fz///////////n9/f////////////T8///////////q/v7///////////3///////////////b+///////////v/f7///////////7//v////////////j+///////////7//7///////////////////////////3+///////////7/v7///////////7//v////////////79//7////////6//7//v////////7/////////////////////////////////////////////////////////2f/////////////h/PH9///+/////+r68fr9//3+//////7////////////f/v7//////////+79/v7///////////j+///////////5/v////////////////////////////3////////////3/v////////////////////////////3+///////////8//////////////////////////////7+///////////9//////////////////////////////79///////////6//////////////7/////////////////////////////////////////////////////////uvv6///////////q+/T+//////////v78/3+//7///////3+///////////s/f7///////////v9/f7+//////////7+///////////+/v7///////////////////////////7////////////+/v////////////7////////////////////////////+////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////+P/////////////6/vz+//////////j++f3///////////39///////////2/f3///////////z++/7+//////////78///////////4/v3///////////3//v7///////////v+///////////1+/7///////////39/v////////////v9///////////8/f7////////////+//////////////z////////////5//7//////////////v/////////////9///////////6///////////////////////////////////////////+////////////////////////////"
    );
    VP8_ZIGZAG = new Uint8Array(
      numbers("0 1 4 8 5 2 3 6 9 12 13 10 7 11 14 15")
    );
    VP8_BANDS = new Uint8Array(numbers("0 1 2 3 6 4 5 6 6 6 6 6 6 6 6 7 0"));
    VP8_BMODE_TREE = numbers("-0 2 -1 4 -2 6 8 12 -3 10 -5 -6 -4 14 -7 16 -8 -9");
    VP8_YMODE_TREE = [-4, 2, 4, 6, -0, -1, -2, -3];
    VP8_YMODE_PROBS = [145, 156, 163, 128];
    VP8_UVMODE_TREE = [-0, 2, -1, 4, -2, -3];
    VP8_UVMODE_PROBS = [142, 114, 183];
    VP8_YMODE_AS_BMODE = [0, 2, 3, 1];
    VP8_SEGMENT_TREE = [2, 4, -0, -1, -2, -3];
    VP8_CATEGORY_PROBS = [
      [173, 148, 140],
      [176, 155, 140, 135],
      [180, 157, 141, 134, 130],
      [254, 254, 243, 230, 196, 177, 153, 140, 133, 130, 129]
    ];
    mul1 = (v) => (v * 20091 >> 16) + v;
    mul2 = (v) => v * 35468 >> 16;
    idctTemp = new Int32Array(16);
    subblockEdge = new Int32Array(13);
  }
});

// src/internal/images.ts
function getNaturalWidth(bitmap) {
  return bitmap.naturalWidth ?? bitmap.width;
}
function getNaturalHeight(bitmap) {
  return bitmap.naturalHeight ?? bitmap.height;
}
function getFullBitmap(bitmap) {
  const width = getNaturalWidth(bitmap);
  const height = getNaturalHeight(bitmap);
  if (width === bitmap.width && height === bitmap.height) {
    return bitmap;
  }
  return {
    width,
    height,
    data: bitmap.full ?? sampleBitmap(bitmap, width, height)
  };
}
function getSampleSource(bitmap) {
  return bitmap.full === void 0 ? bitmap : getFullBitmap(bitmap);
}
function keepFull(bitmap) {
  if (bitmap.full === void 0) {
    return bitmap;
  }
  const image = new WeakRef(bitmap);
  fullBitmaps.add({ image, bytes: bitmap.full.length });
  fullBytes += bitmap.full.length;
  for (const entry of fullBitmaps) {
    if (fullBytes <= MAX_FULL_BYTES) {
      break;
    }
    const image2 = entry.image.deref();
    if (image2 !== void 0) {
      delete image2.full;
    }
    fullBitmaps.delete(entry);
    fullBytes -= entry.bytes;
  }
  return bitmap;
}
function checkImageSize(width, height, format) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`The ${format} image has no size`);
  }
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
    throw new Error(
      `The ${format} image is ${width} by ${height} pixels, more than an image may be`
    );
  }
}
function createYielder(deadline) {
  let last = performance.now();
  return () => {
    if (performance.now() - last < DECODE_SLICE_MS) {
      return void 0;
    }
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        last = performance.now();
        if (Date.now() > deadline) {
          reject(new Error("The image took too long to decode"));
        } else {
          resolve();
        }
      }, 0);
    });
  };
}
function keepAtMost(bitmap) {
  const { width, height } = bitmap;
  if (width * height <= MAX_KEPT_PIXELS) {
    return bitmap;
  }
  const scale = Math.sqrt(MAX_KEPT_PIXELS / (width * height));
  const keptWidth = Math.max(1, Math.floor(width * scale));
  const keptHeight = Math.max(1, Math.floor(height * scale));
  return keepFull({
    width: keptWidth,
    height: keptHeight,
    data: sampleBitmap(bitmap, keptWidth, keptHeight),
    naturalWidth: width,
    naturalHeight: height,
    full: bitmap.data
  });
}
function loadImageCodecs() {
  if (imageCodecs === null) {
    try {
      imageCodecs = (init_imagecodecs(), __toCommonJS(imagecodecs_exports));
    } catch (error) {
      imageCodecs = requireFromSource("./imagecodecs.ts", error);
    }
  }
  return imageCodecs;
}
async function decodeImageForPage(bytes, deadline = Infinity) {
  return keepAtMost(await loadImageCodecs().decodeImage(bytes, deadline));
}
function createBitmap(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}
function sampleBitmap(bitmap, outWidth, outHeight, natural = {
  x: 0,
  y: 0,
  width: getNaturalWidth(bitmap),
  height: getNaturalHeight(bitmap)
}, smooth = true) {
  const out = new Uint8ClampedArray(Math.max(0, outWidth * outHeight * 4));
  if (outWidth <= 0 || outHeight <= 0 || natural.width <= 0 || natural.height <= 0) {
    return out;
  }
  const { width, height, data } = bitmap;
  const keptX = width / getNaturalWidth(bitmap);
  const keptY = height / getNaturalHeight(bitmap);
  const source = {
    x: natural.x * keptX,
    y: natural.y * keptY,
    width: natural.width * keptX,
    height: natural.height * keptY
  };
  const scaleX = source.width / outWidth;
  const scaleY = source.height / outHeight;
  for (let oy = 0; oy < outHeight; oy++) {
    const y0 = source.y + oy * scaleY;
    const y1 = y0 + scaleY;
    for (let ox = 0; ox < outWidth; ox++) {
      const x0 = source.x + ox * scaleX;
      const x1 = x0 + scaleX;
      const at = (oy * outWidth + ox) * 4;
      if (!smooth || scaleX <= 1 && scaleY <= 1) {
        const sx = Math.min(width - 1, Math.max(0, Math.floor((x0 + x1) / 2)));
        const sy = Math.min(height - 1, Math.max(0, Math.floor((y0 + y1) / 2)));
        const from = (sy * width + sx) * 4;
        out[at] = data[from];
        out[at + 1] = data[from + 1];
        out[at + 2] = data[from + 2];
        out[at + 3] = data[from + 3];
        continue;
      }
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let area = 0;
      const yStart = Math.max(0, Math.floor(y0));
      const yEnd = Math.min(height, Math.ceil(y1));
      const xStart = Math.max(0, Math.floor(x0));
      const xEnd = Math.min(width, Math.ceil(x1));
      for (let sy = yStart; sy < yEnd; sy++) {
        const cover = Math.min(sy + 1, y1) - Math.max(sy, y0);
        for (let sx = xStart; sx < xEnd; sx++) {
          const weight = cover * (Math.min(sx + 1, x1) - Math.max(sx, x0));
          const from = (sy * width + sx) * 4;
          const alpha = data[from + 3] * weight;
          r += data[from] * alpha;
          g += data[from + 1] * alpha;
          b += data[from + 2] * alpha;
          a += alpha;
          area += weight;
        }
      }
      if (a > 0) {
        out[at] = r / a;
        out[at + 1] = g / a;
        out[at + 2] = b / a;
        out[at + 3] = a / area;
      }
    }
  }
  return out;
}
function averageBitmap(bitmap, x0, y0, x1, y1) {
  const { width, height, data } = bitmap;
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let area = 0;
  for (let sy = Math.max(0, Math.floor(y0)); sy < Math.min(height, Math.ceil(y1)); sy++) {
    const cover = Math.min(sy + 1, y1) - Math.max(sy, y0);
    for (let sx = Math.max(0, Math.floor(x0)); sx < Math.min(width, Math.ceil(x1)); sx++) {
      const weight = cover * (Math.min(sx + 1, x1) - Math.max(sx, x0));
      const at = (sy * width + sx) * 4;
      const alpha = data[at + 3] * weight;
      r += data[at] * alpha;
      g += data[at + 1] * alpha;
      b += data[at + 2] * alpha;
      a += alpha;
      area += weight;
    }
  }
  return a > 0 ? [r / a, g / a, b / a, a / area] : [0, 0, 0, 0];
}
function registerReplacedContent(owner, read) {
  replacedSources.set(owner, read);
}
function unregisterReplacedContent(owner) {
  replacedSources.delete(owner);
}
function getReplacedContent(owner) {
  return replacedSources.get(owner)?.() ?? null;
}
function isReplacedElement(owner) {
  return replacedSources.has(owner);
}
function resolveImageURL(src, base) {
  if (/^[a-z]:[\\/]/i.test(src)) {
    return new URL(`file:///${src.replace(/\\/g, "/")}`).href;
  }
  return URL.canParse(src, base) ? new URL(src, base).href : null;
}
function checkImageBytes(length) {
  if (length > MAX_IMAGE_BYTES) {
    throw new Error(`The image file is more than ${MAX_IMAGE_BYTES} bytes`);
  }
}
async function readImageResponse(response) {
  const discard = () => response.body?.cancel().catch(() => {
  });
  if (!response.ok) {
    await discard();
    throw new Error(`The image request failed with status ${response.status}`);
  }
  const declared = Number(response.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
    await discard();
    checkImageBytes(declared);
  }
  if (response.body === null) {
    return new Uint8Array(0);
  }
  const reader = response.body.getReader();
  const pieces = [];
  let length = 0;
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    length += value.length;
    if (length > MAX_IMAGE_BYTES) {
      await reader.cancel().catch(() => {
      });
      checkImageBytes(length);
    }
    pieces.push(value);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return bytes;
}
function setDecodeWorkerURL(url) {
  if (current !== null) {
    endWorker(current);
  }
  workerURL = url;
  workersWork = url !== null;
  if (running !== null && running.timer !== null) {
    clearTimeout(running.timer);
    waiting.unshift(running.job);
    running = null;
    startNextDecode();
  }
}
function decodeImageOffThread(bytes, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const job = { bytes, resolve, reject, started: () => {
    } };
    if (signal !== void 0) {
      const onAbort = () => {
        const index = waiting.indexOf(job);
        if (index !== -1) {
          waiting.splice(index, 1);
          reject(signal.reason);
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });
      job.started = () => signal.removeEventListener("abort", onAbort);
    }
    waiting.push(job);
    startNextDecode();
  });
}
function startNextDecode() {
  if (running !== null) {
    return;
  }
  const job = waiting.shift();
  job?.started();
  if (job === void 0) {
    const idle = current;
    if (idle !== null && idle.idle === null) {
      idle.idle = setTimeout(() => endWorker(idle), WORKER_IDLE_MS);
    }
    return;
  }
  const id = nextRequest++;
  const state = workersWork ? getWorker() : null;
  if (state === null) {
    running = { job, id, timer: null };
    decodeImageForPage(job.bytes, Date.now() + DECODE_TIMEOUT_MS).then(job.resolve, job.reject).finally(() => {
      running = null;
      startNextDecode();
    });
    return;
  }
  if (state.idle !== null) {
    clearTimeout(state.idle);
    state.idle = null;
  }
  running = { job, id, timer: startDecodeTimer(id, state) };
  const copy = job.bytes.slice();
  state.worker.post({ id, bytes: copy.buffer }, [copy.buffer]);
}
function startDecodeTimer(id, state) {
  return setTimeout(() => {
    if (running?.id !== id) {
      return;
    }
    const { job } = running;
    running = null;
    job.reject(
      new Error(`The image took more than ${DECODE_TIMEOUT_MS} ms to decode`)
    );
    endWorker(state);
    startNextDecode();
  }, DECODE_TIMEOUT_MS);
}
function finishDecode(id, settle) {
  if (running?.id !== id) {
    return;
  }
  const { job, timer } = running;
  if (timer !== null) {
    clearTimeout(timer);
  }
  running = null;
  settle(job);
  startNextDecode();
}
function getWorker() {
  if (current !== null) {
    return current;
  }
  const url = workerURL;
  if (url === null) {
    return null;
  }
  let state = null;
  const onMessage = (data) => {
    if (state === null || current !== state) {
      return;
    }
    const message = data;
    if (message.ready) {
      state.ready = true;
      if (running !== null && running.timer !== null) {
        clearTimeout(running.timer);
        running.timer = startDecodeTimer(running.id, state);
      }
      return;
    }
    finishDecode(message.id, (job) => {
      if (message.error !== void 0) {
        job.reject(new Error(message.error));
      } else {
        job.resolve(
          keepFull({
            width: message.width,
            height: message.height,
            data: new Uint8ClampedArray(message.data),
            naturalWidth: message.naturalWidth,
            naturalHeight: message.naturalHeight,
            full: message.full && new Uint8ClampedArray(message.full)
          })
        );
      }
    });
  };
  const onError = (error) => {
    if (state === null || current !== state) {
      return;
    }
    const started = state.ready;
    endWorker(state);
    if (!started) {
      workersWork = false;
      if (running !== null) {
        const { job, timer } = running;
        if (timer !== null) {
          clearTimeout(timer);
        }
        running = null;
        waiting.unshift(job);
      }
      startNextDecode();
      return;
    }
    if (running !== null) {
      finishDecode(
        running.id,
        (job) => job.reject(
          new Error(
            error?.message || "The image decoder failed"
          )
        )
      );
    }
  };
  const worker = startWorker(url, onMessage, onError);
  if (worker === null) {
    workersWork = false;
    return null;
  }
  state = { worker, ready: false, idle: null };
  current = state;
  return state;
}
function endWorker(state) {
  if (current === state) {
    current = null;
  }
  if (state.idle !== null) {
    clearTimeout(state.idle);
    state.idle = null;
  }
  state.worker.terminate();
}
function startWorker(url, onMessage, onError) {
  if (RuntimeWorker === void 0) {
    return null;
  }
  try {
    const worker = new RuntimeWorker(url, { type: "module" });
    worker.addEventListener("message", (event) => onMessage(event.data));
    worker.addEventListener("error", (event) => {
      event.preventDefault?.();
      onError(event.error ?? event);
    });
    return {
      post: (message, transfer) => worker.postMessage(message, transfer),
      terminate: () => worker.terminate()
    };
  } catch (_error) {
    return null;
  }
}
function retainDecoder() {
  decoderUsers++;
}
function releaseDecoder() {
  decoderUsers = Math.max(0, decoderUsers - 1);
  if (decoderUsers > 0 || current === null) {
    return;
  }
  if (running !== null && running.timer !== null) {
    clearTimeout(running.timer);
    const { job } = running;
    running = null;
    job.reject(new DOMException("The decoder was closed", "AbortError"));
  }
  endWorker(current);
}
var MAX_FULL_BYTES, fullBitmaps, fullBytes, MAX_IMAGE_SIDE, MAX_IMAGE_PIXELS, DECODE_SLICE_MS, MAX_KEPT_PIXELS, imageCodecs, replacedSources, MAX_IMAGE_BYTES, IMAGE_ACCEPT, DECODE_TIMEOUT_MS, WORKER_IDLE_MS, workerURL, waiting, running, current, workersWork, nextRequest, RuntimeWorker, decoderUsers;
var init_images = __esm({
  "src/internal/images.ts"() {
    "use strict";
    init_require();
    init_timers();
    MAX_FULL_BYTES = 64 << 20;
    fullBitmaps = /* @__PURE__ */ new Set();
    fullBytes = 0;
    MAX_IMAGE_SIDE = 32768;
    MAX_IMAGE_PIXELS = 1 << 26;
    DECODE_SLICE_MS = 16;
    MAX_KEPT_PIXELS = 1 << 20;
    imageCodecs = null;
    replacedSources = /* @__PURE__ */ new WeakMap();
    MAX_IMAGE_BYTES = 1 << 26;
    IMAGE_ACCEPT = "image/webp,image/png,image/jpeg,image/gif,image/bmp;q=0.9,*/*;q=0.5";
    DECODE_TIMEOUT_MS = 1e4;
    WORKER_IDLE_MS = 1e3;
    workerURL = null;
    waiting = [];
    running = null;
    current = null;
    workersWork = true;
    nextRequest = 0;
    RuntimeWorker = globalThis.Worker;
    decoderUsers = 0;
  }
});

export {
  __esm,
  __export,
  __toCommonJS,
  requireFromSource,
  init_require,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  queueMicrotask,
  queueTask,
  init_timers,
  getNaturalWidth,
  getNaturalHeight,
  getFullBitmap,
  getSampleSource,
  MAX_IMAGE_PIXELS,
  keepAtMost,
  loadImageCodecs,
  decodeImageForPage,
  createBitmap,
  sampleBitmap,
  averageBitmap,
  registerReplacedContent,
  unregisterReplacedContent,
  getReplacedContent,
  isReplacedElement,
  resolveImageURL,
  IMAGE_ACCEPT,
  readImageResponse,
  DECODE_TIMEOUT_MS,
  setDecodeWorkerURL,
  decodeImageOffThread,
  retainDecoder,
  releaseDecoder,
  init_images
};
//# sourceMappingURL=chunk-3K6PPDIQ.js.map
