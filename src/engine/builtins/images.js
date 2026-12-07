// The image-processing subset used by the class exercises.
import { decode as decodePng, encode as encodePng, convertIndexedToRgb, hasPngSignature } from 'fast-png';
import UTIF from 'utif';
import { Tensor, MError, colVec, isStringLike, saturate, toStr, zeros } from '../value.js';

const clamp = (x) => Math.max(0, Math.min(1, x));
const intensityRange = (cls) => ({ uint8: [0, 255], uint16: [0, 65535], int16: [-32768, 32767] })[cls] || [0, 1];
const imageClass = new Set(['logical', 'uint8', 'uint16', 'int16', 'single', 'double']);

function realImage(image, name) {
  if (image?.type !== 'num' || !imageClass.has(image.cls) || image.im || !image.numel) {
    throw new MError('Expected a nonempty real image.', '', name);
  }
  return image;
}

function grayImage(value, name) {
  const image = realImage(value, name);
  if (image.dims) throw new MError('Expected a two-dimensional grayscale image.', '', name);
  return image;
}

function fromPixels(width, height, channels, data, stride, cls, scale = 1) {
  const plane = width * height;
  const pixels = new Float64Array(plane * channels);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      for (let channel = 0; channel < channels; channel++) {
        pixels[row + col * height + channel * plane] = data[(row * width + col) * stride + channel] * scale;
      }
    }
  }
  return new Tensor(height, width, pixels, null, cls, [height, width, channels]);
}

function readPng(bytes) {
  const png = decodePng(bytes);
  const { width, height, depth, channels, data } = png;
  if (png.palette) {
    const rgb = convertIndexedToRgb(png);
    return fromPixels(width, height, 3, rgb, rgb.length / (width * height), 'uint8');
  }
  if (depth < 8) {
    const rowBytes = Math.ceil(width * depth / 8);
    const mask = 2 ** depth - 1;
    const pixels = Uint8Array.from({ length: width * height }, (_, i) => {
      const bit = i % width * depth;
      return (data[Math.floor(i / width) * rowBytes + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask;
    });
    return fromPixels(width, height, 1, pixels, 1, depth === 1 ? 'logical' : 'uint8', depth === 1 ? 1 : 255 / mask);
  }
  return fromPixels(width, height, channels < 3 ? 1 : 3, data, channels, depth === 16 ? 'uint16' : 'uint8');
}

function readTiff(bytes) {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const pages = UTIF.decode(buffer);
  const first = pages.find(page => page.t256 && page.t257);
  if (!first) throw new Error('No image found in TIFF.');
  const photometric = first.t262?.[0];
  const grayscale = photometric === 0 || photometric === 1;
  const depth = first.t258?.[0] ?? 1;
  if (depth > 8) throw new Error('This TIFF bit depth is unsupported.');
  UTIF.decodeImage(buffer, first, pages);
  const binary = grayscale && depth === 1;
  return fromPixels(first.width, first.height, grayscale ? 1 : 3, UTIF.toRGBA8(first), 4,
    binary ? 'logical' : 'uint8', binary ? 1 / 255 : 1);
}

function readImage(I, filename) {
  if (!isStringLike(filename)) throw new MError('Expected an image filename.', '', 'imread');
  const name = toStr(filename);
  const bytes = I.host.readBinary(name);
  if (!bytes) throw new MError(`Unable to find file '${name}'.`, '', 'imread');
  try {
    if (hasPngSignature(bytes)) return readPng(bytes);
    if (/^(II\x2a\x00|MM\x00\x2a)$/.test(String.fromCharCode(...bytes.subarray(0, 4)))) return readTiff(bytes);
    throw new Error('Supported formats are PNG and TIFF.');
  } catch (error) {
    throw new MError(`Unable to read '${name}': ${error.message}`, '', 'imread');
  }
}

export function imageSeries(value, limits, name = 'imshow') {
  const image = realImage(value, name);
  if (image.dims && (image.dims.length !== 3 || image.dims[2] !== 3)) {
    throw new MError('Expected a grayscale or RGB image.', '', name);
  }
  let [lo, hi] = intensityRange(image.cls);
  const channels = image.dims ? 3 : 1;
  if (limits) {
    if (channels === 3 || limits.type !== 'num' || ![0, 2].includes(limits.numel)) {
      throw new MError('Expected grayscale display limits [low high] or [].', '', name);
    }
    if (limits.numel) {
      [lo, hi] = limits.re;
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) throw new MError('Invalid display limits.', '', name);
    } else {
      lo = Infinity;
      hi = -Infinity;
      for (const x of image.re) if (Number.isFinite(x)) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    }
  }
  const { cols: width, rows: height } = image;
  const plane = width * height;
  const data = new Uint8Array(plane * channels);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      for (let channel = 0; channel < channels; channel++) {
        const value = image.re[row + col * height + channel * plane];
        data[(row * width + col) * channels + channel] = Math.round(255 * clamp((value - lo) / (hi - lo || 1)));
      }
    }
  }
  const bytes = encodePng({ width, height, channels, data });
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { kind: 'image', width, height, source: 'data:image/png;base64,' + btoa(binary) };
}

export function montageImage(args) {
  const stack = realImage(args[0], 'montage');
  const [, , channels = 1, frames = 1] = stack.dims || [];
  if (![1, 3].includes(channels) || stack.dims?.length > 4) {
    throw new MError('Expected an M-by-N-by-1-by-K grayscale or M-by-N-by-3-by-K RGB image stack.', '', 'montage');
  }
  let cols = Math.ceil(Math.sqrt(frames)), rows = Math.ceil(frames / cols);
  if (args.length > 1) {
    const [, option, size] = args;
    if (!isStringLike(option) || toStr(option).toLowerCase() !== 'size' || size?.type !== 'num' || size.numel !== 2) {
      throw new MError("Expected montage(I, 'Size', [rows cols]).", '', 'montage');
    }
    [rows, cols] = size.re;
    if (Number.isNaN(rows)) rows = Math.ceil(frames / cols);
    if (Number.isNaN(cols)) cols = Math.ceil(frames / rows);
    if (![rows, cols].every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new MError('Montage dimensions must be positive integers.', '', 'montage');
    }
  }
  const { rows: h, cols: w } = stack;
  const height = h * rows, width = w * cols, plane = h * w;
  const pixels = new Float64Array(height * width * channels);
  for (let frame = 0; frame < Math.min(rows * cols, frames); frame++) {
    const top = Math.floor(frame / cols) * h, left = frame % cols * w;
    for (let c = 0; c < channels; c++) {
      for (let x = 0; x < w; x++) {
        const start = (frame * channels + c) * plane + x * h;
        pixels.set(stack.re.subarray(start, start + h), (c * width + left + x) * height + top);
      }
    }
  }
  return new Tensor(height, width, pixels, null, stack.cls, [height, width, channels]);
}

function normalized(image) {
  const [lo, hi] = intensityRange(image.cls);
  return image.re.map(x => clamp((x - lo) / (hi - lo)));
}

function fromNormalized(image, values) {
  const [lo, hi] = intensityRange(image.cls);
  return new Tensor(image.rows, image.cols, values.map(v => saturate(lo + v * (hi - lo), image.cls)), null, image.cls);
}

function countBins(values, bins) {
  const counts = new Float64Array(bins);
  for (const value of values) if (!Number.isNaN(value)) counts[Math.round(value * (bins - 1))]++;
  return counts;
}

function positiveInt(value, name, minimum = 1) {
  const n = value?.re?.[0];
  if (value?.numel !== 1 || !Number.isSafeInteger(n) || n < minimum) {
    throw new MError(`Expected an integer bin count of at least ${minimum}.`, '', name);
  }
  return n;
}

function contrastLimits(values, low, high) {
  const sorted = values.filter(Number.isFinite).sort();
  if (!sorted.length) return [0, 1];
  const a = sorted[Math.min(sorted.length - 1, Math.floor(low * sorted.length))];
  const b = sorted[Math.max(0, Math.ceil(high * sorted.length) - 1)];
  return a < b ? [a, b] : [0, 1];
}

function limitPair(arg, name) {
  if (!arg || arg.numel === 0) return [0, 1];
  if (arg.type !== 'num' || arg.im || arg.numel !== 2 || !arg.re.every(x => x >= 0 && x <= 1)) {
    throw new MError('Limits must be a two-element vector with values in [0, 1].', '', name);
  }
  return arg.re;
}

function equalize(values, levels) {
  const bins = 256;
  const counts = countBins(values, bins);
  const total = counts.reduce((a, b) => a + b, 0);
  let cumulative = 0;
  const lut = counts.map(count => {
    cumulative += count;
    // Match the source CDF to a uniform target histogram with the requested levels.
    const fraction = (cumulative - count / 2) / (total || 1);
    return Math.max(0, Math.min(levels - 1, Math.ceil(fraction * levels - 0.5) - 1)) / (levels - 1);
  });
  return values.map(v => lut[Math.round(v * (bins - 1))]);
}

function tileMapping(counts, pixels) {
  const bins = counts.length;
  const minimum = Math.ceil(pixels / bins);
  const limit = minimum + Math.round(0.01 * (pixels - minimum));
  let excess = 0;
  for (let i = 0; i < bins; i++) {
    excess += Math.max(0, counts[i] - limit);
    counts[i] = Math.min(counts[i], limit);
  }
  while (excess > 0) {
    const active = [];
    for (let i = 0; i < bins; i++) if (counts[i] < limit) active.push(i);
    const share = Math.floor(excess / active.length);
    if (share === 0) {
      for (let i = 0; i < excess; i++) counts[active[Math.floor(i * active.length / excess)]]++;
      break;
    }
    for (const i of active) {
      const add = Math.min(share, limit - counts[i]);
      counts[i] += add;
      excess -= add;
    }
  }
  let cumulative = 0;
  return counts.map(count => (cumulative += count) / pixels);
}

// CLAHE with the default 8-by-8 grid and bilinear blending between tile centres.
function adaptiveEqualize(image, values) {
  const bins = 256;
  const { rows, cols } = image;
  const tileRows = Math.min(8, rows), tileCols = Math.min(8, cols);
  const rowSize = Math.ceil(rows / tileRows), colSize = Math.ceil(cols / tileCols);
  const mappings = [];
  // Symmetric padding makes the edge tiles the same size as the interior tiles.
  const reflect = (i, size) => i >= size ? 2 * size - i - 1 : i;
  for (let col = 0; col < tileCols; col++) {
    for (let row = 0; row < tileRows; row++) {
      const counts = new Float64Array(bins);
      for (let x = 0; x < colSize; x++) {
        const c = reflect(col * colSize + x, cols);
        for (let y = 0; y < rowSize; y++) {
          const r = reflect(row * rowSize + y, rows);
          const v = values[c * rows + r];
          counts[Number.isNaN(v) ? 0 : Math.round(v * (bins - 1))]++;
        }
      }
      mappings.push(tileMapping(counts, rowSize * colSize));
    }
  }
  const position = (pixel, size, tiles) => Math.max(0, Math.min(tiles - 1, (pixel + 0.5) / size - 0.5));
  const mix = (a, b, fraction) => a + (b - a) * fraction;
  return values.map((v, i) => {
    const bin = Math.round(v * (bins - 1));
    const y = position(i % rows, rowSize, tileRows), x = position(Math.floor(i / rows), colSize, tileCols);
    const top = Math.floor(y), bottom = Math.ceil(y), left = Math.floor(x), right = Math.ceil(x);
    const at = (c, r) => mappings[c * tileRows + r][bin];
    return mix(mix(at(left, top), at(right, top), x - left), mix(at(left, bottom), at(right, bottom), x - left), y - top);
  });
}

export function installImages(I) {
  const R = (name, fn, minArgs, maxArgs) => I.register(name, fn, { minArgs, maxArgs });
  R('imread', ([name]) => readImage(I, name), 1, 1);
  R('rgb2gray', ([value]) => {
    const image = realImage(value, 'rgb2gray');
    if (image.dims?.length !== 3 || image.dims[2] !== 3) throw new MError('Expected an RGB image.', '', 'rgb2gray');
    const out = zeros(image.rows, image.cols, image.cls);
    const n = out.numel;
    for (let i = 0; i < n; i++) {
      out.re[i] = saturate(0.2989360213 * image.re[i] + 0.5870430745 * image.re[i + n] + 0.1140209043 * image.re[i + 2 * n], image.cls);
    }
    return out;
  }, 1, 1);

  R('imhist', ([value, n], nout) => {
    const image = grayImage(value, 'imhist');
    const bins = n ? positiveInt(n, 'imhist') : image.cls === 'logical' ? 2 : 256;
    const [lo, hi] = intensityRange(image.cls);
    const x = colVec(Array.from({ length: bins }, (_, i) => lo + (hi - lo) * i / (bins - 1 || 1)));
    const counts = colVec(countBins(normalized(image), bins));
    if (nout) return nout > 1 ? [counts, x] : counts;
    I.plot.command('stem', [x, counts]);
    I.plot.command('xlim', [colVec(bins > 1 ? [lo, hi] : [lo - 0.5, lo + 0.5])]);
  }, 1, 2);
  R('stretchlim', ([value, tolerance]) => {
    const image = grayImage(value, 'stretchlim');
    const [lo, hi] = tolerance?.numel === 1 ? [tolerance.re[0], 1 - tolerance.re[0]]
      : tolerance ? limitPair(tolerance, 'stretchlim') : [0.01, 0.99];
    if (!(lo >= 0 && hi <= 1 && lo < hi)) throw new MError('Invalid saturation limits.', '', 'stretchlim');
    return colVec(contrastLimits(normalized(image), lo, hi));
  }, 1, 2);
  R('imadjust', ([value, inRange, outRange, gamma]) => {
    const image = grayImage(value, 'imadjust');
    const values = normalized(image);
    const [lo, hi] = inRange ? limitPair(inRange, 'imadjust') : contrastLimits(values, 0.01, 0.99);
    const [outLo, outHi] = limitPair(outRange, 'imadjust');
    const exponent = gamma ? gamma.re?.[0] : 1;
    if (!(hi > lo) || (gamma && (gamma.numel !== 1 || !Number.isFinite(exponent) || exponent < 0))) {
      throw new MError('Input limits must increase and gamma must be a nonnegative scalar.', '', 'imadjust');
    }
    return fromNormalized(image, values.map(v => outLo + (outHi - outLo) * clamp((v - lo) / (hi - lo)) ** exponent));
  }, 1, 4);
  R('histeq', ([value, n]) => {
    const image = grayImage(value, 'histeq');
    return fromNormalized(image, equalize(normalized(image), n ? positiveInt(n, 'histeq', 2) : 64));
  }, 1, 2);
  R('adapthisteq', ([value]) => {
    const image = grayImage(value, 'adapthisteq');
    return fromNormalized(image, adaptiveEqualize(image, normalized(image)));
  }, 1, 1);
}
