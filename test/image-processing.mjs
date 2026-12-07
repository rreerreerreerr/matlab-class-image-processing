import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decode } from 'fast-png';
import { makeEngine } from './run.mjs';
import { figureToPlotly } from '../src/app/figures.js';
import { dimensions } from '../src/engine/value.js';

const sampleDir = new URL('../public/examples/image-processing/', import.meta.url);
const files = Object.fromEntries(['cameraman.tif', 'peppers.png', 'mri.mat', 'pout.tif'].map(
  name => [name, readFileSync(new URL(name, sampleDir))],
));

function runSession(name) {
  const engine = makeEngine({ ...files });
  let figures;
  engine.I.host.plot = payload => { figures = payload.figures; };
  const output = engine.script(name, readFileSync(new URL(name + '.m', sampleDir), 'utf8'));
  assert.doesNotMatch(output, /Error|error:/);
  engine.I.flushPlots();
  return { ...engine, figures, output, vars: engine.I.base.vars };
}

const first = runSession('session1_image_basics');
assert.match(first.output, /Minimum value: 7   Maximum value: 253/);
assert.equal(first.figures.length, 9);
assert.equal(first.vars.get('I').cls, 'uint8');
assert.equal(first.vars.get('I').re[0], 156);
assert.equal(first.vars.get('I2').re[49 * 256 + 49], 255);
assert.equal(first.vars.get('I3').re[49 * 256 + 49], 0);
assert.deepEqual(dimensions(first.vars.get('J')), [101, 101]);
assert.equal(first.vars.get('brighter').re[0], 216);
assert(first.vars.get('brighter').re.includes(255));
assert(first.vars.get('darker').re.includes(0));
assert.deepEqual(dimensions(first.vars.get('C')), [384, 512, 3]);
assert.deepEqual(['R', 'G', 'B'].map(n => first.vars.get(n).re[0]), [62, 29, 64]);
assert.equal(first.vars.get('Cgray').re[0], 43);
assert.deepEqual(dimensions(first.vars.get('D')), [128, 128, 1, 27]);
assert.deepEqual(dimensions(first.vars.get('S')), [128, 128]);

const rgb = figureToPlotly(first.figures[5]);
assert.equal(rgb.data.length, 4);
assert.deepEqual(rgb.layout.yaxis.range, [384.5, 0.5]);
const readTrace = trace => decode(Buffer.from(trace.source.split(',')[1], 'base64'));
assert.deepEqual([...readTrace(rgb.data[0]).data.subarray(0, 3)], [62, 29, 64]);
const montage = readTrace(figureToPlotly(first.figures[7]).data[0]);
assert.deepEqual([montage.height, montage.width], [384, 1152]);
assert.equal(montage.data[2 * 128 * montage.width + 8 * 128], first.vars.get('D').re[26 * 128 * 128]);

assert.equal(first.run('Cb=C+60; Dl=D(:,:,1,end); D(1,1,1,1)=255;'), '');
assert.deepEqual(dimensions(first.vars.get('Cb')), [384, 512, 3]);
assert.equal(first.vars.get('Cb').re[0], 122);
assert.equal(first.vars.get('D').re[0], 255);
assert.deepEqual(dimensions(first.vars.get('Dl')), [128, 128]);
assert.equal(first.run("save('roundtrip.mat','D'); clear D; load roundtrip;"), '');
assert.deepEqual(dimensions(first.vars.get('D')), [128, 128, 1, 27]);

const second = runSession('session2_contrast_histogram');
assert.match(second.output, /Minimum: 74   Maximum: 224/);
assert.equal(second.figures.length, 6);
assert.equal(second.figures[0].axes[1].series[0].kind, 'stem');
assert.equal(second.run('[counts,bins]=imhist(I);'), '');
const counts = second.vars.get('counts').re;
assert.equal(counts.reduce((a, b) => a + b, 0), 291 * 240);
assert.equal(counts[0], 0);
assert.equal(second.vars.get('bins').re[255], 255);
for (const name of ['J1', 'J2', 'J3', 'Ia', 'Ib']) {
  const image = second.vars.get(name);
  assert.deepEqual(dimensions(image), [291, 240]);
  assert.equal(image.cls, 'uint8');
  assert.notDeepEqual(image.re, second.vars.get('I').re);
}
assert(second.vars.get('Ia').re[0] > 107);
assert(second.vars.get('Ib').re[0] < 107);
assert.notDeepEqual(second.vars.get('J2').re, second.vars.get('J3').re);
console.log('ok   image processing sessions');
