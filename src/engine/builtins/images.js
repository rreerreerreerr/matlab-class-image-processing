// The image-processing subset used by the class exercises.
import { decode as decodePng, encode as encodePng, convertIndexedToRgb, hasPngSignature } from 'fast-png';
import UTIF from 'utif';
import jpeg from 'jpeg-js';
import { rand01, randn01 } from './util.js';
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
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      const { width, height, data } = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: false });
      return fromPixels(width, height, 3, data, 3, 'uint8');
    }
    if (/^(II\x2a\x00|MM\x00\x2a)$/.test(String.fromCharCode(...bytes.subarray(0, 4)))) return readTiff(bytes);
    throw new Error('Supported formats are PNG, JPEG and TIFF.');
  } catch (error) {
    throw new MError(`Unable to read '${name}': ${error.message}`, '', 'imread');
  }
}

const defaultImageSeries = new WeakMap();
const grayscaleSources = new WeakMap();

function intensitySeries(image, range, colorscale) {
  const { rows: height, cols: width } = image;
  const z = Array.from({ length: height }, (_, row) =>
    Array.from({ length: width }, (_, col) => {
      const value = image.re[col * height + row];
      return Number.isFinite(value) ? value : null;
    }));
  return { kind: 'intensityImage', width, height, range, colorscale, z };
}

export function imageWithScale(series) {
  const image = grayscaleSources.get(series);
  return image ? intensitySeries(image, intensityRange(image.cls)) : series;
}

function indexedImage(image, map) {
  if (map.dims || !['double', 'single', 'uint8'].includes(map.cls) || map.im ||
      !map.rows || !map.re.every(x => x >= 0 && x <= (map.cls === 'uint8' ? 255 : 1))) {
    throw new MError('Expected a colormap with three RGB columns and valid color values.', '', 'imshow');
  }
  const colorscale = [];
  const n = map.rows, scale = map.cls === 'uint8' ? 1 : 255;
  for (let row = 0; row < n; row++) {
    const rgb = [map.re[row], map.re[row + n], map.re[row + 2 * n]].map(x => Math.round(x * scale));
    const color = `rgb(${rgb.join(',')})`;
    colorscale.push([row / n, color], [(row + 1) / n, color]);
  }
  const base = ['uint8', 'uint16', 'logical'].includes(image.cls) ? 0 : 1;
  return intensitySeries(image, [base - 0.5, base + n - 0.5], colorscale);
}

export function imageSeries(value, limits, name = 'imshow') {
  const image = realImage(value, name);
  if (image.dims && (image.dims.length !== 3 || image.dims[2] !== 3)) {
    throw new MError('Expected a grayscale or RGB image.', '', name);
  }
  const channels = image.dims ? 3 : 1;
  if (limits && channels === 1) {
    if (limits.type === 'num' && limits.cols === 3 && limits.numel) return indexedImage(image, limits);
    if (limits.type !== 'num' || limits.im || ![0, 2].includes(limits.numel)) {
      throw new MError('Expected a colormap, grayscale display limits [low high], or [].', '', name);
    }
    if (limits.numel) {
      const [lo, hi] = limits.re;
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) throw new MError('Invalid display limits.', '', name);
      return intensitySeries(image, [lo, hi]);
    }
    let lo = Infinity, hi = -Infinity;
    for (const x of image.re) if (Number.isFinite(x)) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    const range = lo < hi ? [lo, hi] : Number.isFinite(lo) ? [lo, lo + 1] : [0, 1];
    return intensitySeries(image, range);
  }
  if (limits && channels === 3 && limits.type !== 'num') {
    throw new MError('Expected grayscale display limits or a colormap.', '', name);
  }
  if (defaultImageSeries.has(image)) return defaultImageSeries.get(image);
  const [lo, hi] = intensityRange(image.cls);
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
  const bytes = encodePng({ width, height, channels, data }, { zlib: { level: 1 } });
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  const series = { kind: 'image', width, height, source: 'data:image/png;base64,' + btoa(binary) };
  defaultImageSeries.set(image, series);
  if (channels === 1) grayscaleSources.set(series, image);
  return series;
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
  return new Tensor(image.rows, image.cols, values.map(v => saturate(lo + v * (hi - lo), image.cls)), null, image.cls, image.dims);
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

function windowSize(arg, name, allowScalar = false) {
  if (!arg) return [3, 3];
  if (arg.type === 'num' && !arg.im) {
    const size = Array.from(arg.re);
    if (allowScalar && size.length === 1) size.push(size[0]);
    if (size.length === 2 && size.every(n => Number.isSafeInteger(n) && n > 0)) return size;
  }
  throw new MError('Expected a neighborhood size with positive integer dimensions.', '', name);
}

function matrixToGray(value, range) {
  const image = grayImage(value, 'mat2gray');
  let min = Infinity, max = -Infinity;
  if (range) {
    if (range.type !== 'num' || range.im || range.numel !== 2 || !range.re.every(Number.isFinite)) {
      throw new MError('Expected a finite intensity range [min max].', '', 'mat2gray');
    }
    [min, max] = range.re;
    if (min > max) throw new MError('The intensity range must be increasing.', '', 'mat2gray');
  } else {
    for (const x of image.re) {
      if (!Number.isNaN(x)) { min = Math.min(min, x); max = Math.max(max, x); }
    }
  }
  const re = min === max ? image.re.map(clamp) : image.re.map(x => clamp((x - min) / (max - min)));
  return new Tensor(image.rows, image.cols, re);
}

function addImageNoise(image, mode, args) {
  const name = 'imnoise';
  const type = isStringLike(mode) ? toStr(mode).toLowerCase() : '';
  const scalar = (arg, fallback) => {
    if (!arg) return fallback;
    if (arg.type !== 'num' || arg.im || arg.numel !== 1 || !Number.isFinite(arg.re[0])) {
      throw new MError('Noise parameters must be finite real scalars.', '', name);
    }
    return arg.re[0];
  };
  if (type === 'gaussian') {
    const mean = scalar(args[0], 0), variance = scalar(args[1], 0.01);
    if (variance < 0) throw new MError('Gaussian variance must be nonnegative.', '', name);
    const sigma = Math.sqrt(variance);
    return fromNormalized(image, normalized(image).map(x => clamp(x + mean + sigma * randn01())));
  }
  if (type === 'salt & pepper') {
    const density = scalar(args[0], 0.05);
    if (args.length > 1 || density < 0 || density > 1) throw new MError('Expected a noise density in [0, 1].', '', name);
    return fromNormalized(image, normalized(image).map(x => {
      const sample = rand01();
      return sample < density / 2 ? 0 : sample >= 1 - density / 2 ? 1 : x;
    }));
  }
  throw new MError("Supported noise types are 'gaussian' and 'salt & pepper'.", '', name);
}

function linearImageFilter(I, image, kernel, opts) {
  const name = 'imfilter';
  if (kernel?.type !== 'num' || kernel.im || kernel.dims || !kernel.numel) {
    throw new MError('Expected a nonempty real 2-D filter kernel.', '', name);
  }
  let replicate = false, fill = 0, convolution = false;
  for (const option of opts) {
    if (isStringLike(option)) {
      const mode = toStr(option).toLowerCase();
      if (mode === 'replicate') { replicate = true; continue; }
      if (mode === 'conv' || mode === 'corr') { convolution = mode === 'conv'; continue; }
      if (mode === 'same') continue;
    } else if (option.type === 'num' && !option.im && option.numel === 1) {
      fill = option.re[0]; replicate = false; continue;
    }
    throw new MError('Unsupported filter option.', '', name);
  }
  const { rows, cols } = image;
  const size = rows * cols, hr = kernel.rows, hc = kernel.cols;
  const top = Math.floor((hr - 1) / 2), left = Math.floor((hc - 1) / 2);
  const output = new Float64Array(image.numel);
  const weights = convolution ? kernel.re.slice().reverse() : kernel.re;
  for (let start = 0; start < image.numel; start += size) {
    for (let col = 0; col < cols; col++) {
      I.host.checkInterrupt?.();
      for (let row = 0; row < rows; row++) {
        let sum = 0;
        for (let kc = 0; kc < hc; kc++) {
          const x = col + kc - left;
          for (let kr = 0; kr < hr; kr++) {
            const y = row + kr - top;
            let pixel = fill;
            if (replicate) pixel = image.re[start + Math.min(cols - 1, Math.max(0, x)) * rows + Math.min(rows - 1, Math.max(0, y))];
            else if (x >= 0 && x < cols && y >= 0 && y < rows) pixel = image.re[start + x * rows + y];
            sum += weights[kc * hr + kr] * pixel;
          }
        }
        output[start + col * rows + row] = saturate(sum, image.cls);
      }
    }
  }
  return new Tensor(rows, cols, output, null, image.cls, image.dims);
}

// Slide along each column, updating only the rows entering and leaving the window.
function medianUint8(read, rows, cols, height, width, output, checkInterrupt) {
  const bins = new Int32Array(256), groups = new Int32Array(16);
  const area = height * width;
  const top = Math.floor((height - 1) / 2), left = Math.floor((width - 1) / 2);
  const adjust = (y, x, delta) => {
    const value = read(y, x);
    bins[value] += delta;
    groups[value >> 4] += delta;
  };
  const rank = (target) => {
    let group = 0;
    while (target >= groups[group]) target -= groups[group++];
    let value = group * 16;
    while (target >= bins[value]) target -= bins[value++];
    return value;
  };
  for (let col = 0; col < cols; col++) {
    checkInterrupt();
    bins.fill(0);
    groups.fill(0);
    const start = col - left, end = start + width;
    for (let x = start; x < end; x++) {
      for (let y = -top; y < height - top; y++) adjust(y, x, 1);
    }
    for (let row = 0; row < rows; row++) {
      const middle = rank(Math.floor(area / 2));
      output[col * rows + row] = area % 2 ? middle : Math.trunc((middle + rank(area / 2 - 1)) / 2);
      if (row + 1 < rows) {
        for (let x = start; x < end; x++) {
          adjust(row - top, x, -1);
          adjust(row - top + height, x, 1);
        }
      }
    }
  }
}

function medianImageFilter(I, image, [height, width], pad) {
  const name = 'medfilt2';
  const mode = pad ? (isStringLike(pad) ? toStr(pad).toLowerCase() : '') : 'zeros';
  if (!['zeros', 'symmetric', 'indexed'].includes(mode)) throw new MError('Unsupported median filter padding.', '', name);
  const { rows, cols } = image;
  const outside = mode === 'indexed' && ['single', 'double'].includes(image.cls) ? 1 : 0;
  const reflect = (i, n) => {
    const period = 2 * n, k = ((i % period) + period) % period;
    return k < n ? k : period - 1 - k;
  };
  const read = (y, x) => {
    if (x >= 0 && x < cols && y >= 0 && y < rows) return image.re[x * rows + y];
    return mode === 'symmetric' ? image.re[reflect(x, cols) * rows + reflect(y, rows)] : outside;
  };
  const output = new Float64Array(image.numel);
  const checkInterrupt = () => I.host.checkInterrupt?.();
  if (image.cls === 'uint8') {
    medianUint8(read, rows, cols, height, width, output, checkInterrupt);
  } else {
    const window = new Float64Array(height * width);
    const top = Math.floor((height - 1) / 2), left = Math.floor((width - 1) / 2);
    const mid = Math.floor(window.length / 2);
    for (let col = 0; col < cols; col++) {
      checkInterrupt();
      for (let row = 0; row < rows; row++) {
        let i = 0;
        for (let x = 0; x < width; x++) {
          for (let y = 0; y < height; y++) window[i++] = read(row - top + y, col - left + x);
        }
        window.sort();
        const median = window.length % 2 ? window[mid] : (window[mid - 1] + window[mid]) / 2;
        output[col * rows + row] = saturate(Number.isFinite(median) && !['double', 'single'].includes(image.cls)
          ? Math.trunc(median) : median, image.cls);
      }
    }
  }
  return new Tensor(rows, cols, output, null, image.cls);
}

export function installImages(I) {
  const R = (name, fn, minArgs, maxArgs) => I.register(name, fn, { minArgs, maxArgs });
  R('imread', ([name]) => readImage(I, name), 1, 1);
  R('mat2gray', ([value, range]) => matrixToGray(value, range), 1, 2);
  R('im2uint8', ([value]) => {
    const image = realImage(value, 'im2uint8');
    if (image.cls === 'uint8') return image;
    const re = normalized(image).map(x => saturate(x * 255, 'uint8'));
    return new Tensor(image.rows, image.cols, re, null, 'uint8', image.dims);
  }, 1, 1);
  R('imnoise', ([value, mode, ...args]) => addImageNoise(realImage(value, 'imnoise'), mode, args), 2, 4);
  R('fspecial', ([type, size]) => {
    if (!isStringLike(type) || toStr(type).toLowerCase() !== 'average') {
      throw new MError("Supported filter type is 'average'.", '', 'fspecial');
    }
    const [rows, cols] = windowSize(size, 'fspecial', true);
    const kernel = zeros(rows, cols);
    kernel.re.fill(1 / kernel.numel);
    return kernel;
  }, 1, 2);
  R('imfilter', ([value, kernel, ...opts]) => linearImageFilter(I, realImage(value, 'imfilter'), kernel, opts), 2);
  R('medfilt2', ([value, size, pad]) => medianImageFilter(I, grayImage(value, 'medfilt2'), windowSize(size, 'medfilt2'), pad), 1, 3);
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
