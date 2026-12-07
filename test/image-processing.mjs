import assert from 'node:assert/strict';
import { decode, encode } from 'fast-png';
import UTIF from 'utif';
import { makeEngine } from './run.mjs';
import { figureToPlotly } from '../src/app/figures.js';
import { writeMat } from '../src/engine/builtins/files.js';
import { Tensor, dimensions } from '../src/engine/value.js';
import { isBinaryName } from '../src/app/store.js';

const rgb = Uint8Array.of(60, 30, 90, 255, 40, 80, 15, 69, 240, 10, 80, 150);
const values = Uint8Array.from({ length: 16 * 24 }, (_, i) => 70 + (i * 13) % 130);
const stack = new Tensor(2, 3, Float64Array.from({ length: 18 }, (_, i) => 20 + i), null, 'uint8', [2, 3, 1, 3]);
const { I, run } = makeEngine({
  'rgb.png': encode({ width: 2, height: 2, channels: 3, data: rgb }),
  'gray.png': encode({ width: 24, height: 16, channels: 1, data: values }),
  'rgb.tif': new Uint8Array(UTIF.encodeImage(Uint8Array.of(60, 30, 90, 255).buffer, 1, 1)),
  'stack.mat': writeMat([['D', stack]]),
});
const vars = I.base.vars;
let figures;
I.host.plot = (payload) => { figures = payload.figures; };

assert(isBinaryName('photo.TIFF'));
assert.match(run(`
  I=imread('gray.png'); C=imread('rgb.png'); T=imread('rgb.tif');
  R=C(:,:,1); G=C(:,:,2); B=C(:,:,3); Gray=rgb2gray(C); Cb=C+60;
  I2=I; I2(2:3,2:3)=255;
  fprintf('Min: %d, max: %d\\n',min(I(:)),max(I(:)));
  load stack; S=D(:,:,1,end); D(1,1,1,2)=255;
  save('roundtrip.mat','D'); clear D; load roundtrip;
  figure; subplot(1,2,1); imshow(C); subplot(1,2,2); imhist(I);
  figure; montage(D,'Size',[1 3]);
`), /^Min: 70, max: 187\n$/);
I.flushPlots();

assert.deepEqual(dimensions(vars.get('C')), [2, 2, 3]);
assert.deepEqual(['R', 'G', 'B'].map(n => vars.get(n).re[0]), [60, 30, 90]);
assert.deepEqual([...vars.get('T').re], [60, 30, 90]);
assert.equal(vars.get('Gray').re[0], 46);
assert.equal(vars.get('Cb').re[0], 120);
assert(vars.get('Cb').re.includes(255));
assert.equal(vars.get('I2').re[17], 255);
assert.equal(vars.get('I').cls, 'uint8');
assert.deepEqual(dimensions(vars.get('D')), [2, 3, 1, 3]);
assert.equal(vars.get('D').re[6], 255);
assert.deepEqual([...vars.get('S').re], [32, 33, 34, 35, 36, 37]);

const plot = figureToPlotly(figures[0]);
const readTrace = trace => decode(Buffer.from(trace.source.split(',')[1], 'base64'));
assert.deepEqual(plot.layout.yaxis.range, [2.5, 0.5]);
assert.deepEqual([...readTrace(plot.data[0]).data], [...rgb]);
assert.equal(figures[0].axes[1].series[0].kind, 'stem');
const montage = readTrace(figureToPlotly(figures[1]).data[0]);
assert.deepEqual([montage.height, montage.width], [2, 9]);
assert.equal(montage.data[3], 255);

assert.equal(run(`
  [counts,bins]=imhist(I); J1=imadjust(I,stretchlim(I),[0 1]);
  J2=histeq(I); J3=adapthisteq(I);
  Ia=imadjust(I,[],[],0.5); Ib=imadjust(I,[],[],2);
`), '');
assert.equal(vars.get('counts').re.reduce((a, b) => a + b, 0), values.length);
assert.equal(vars.get('bins').re[255], 255);
for (const name of ['J1', 'J2', 'J3', 'Ia', 'Ib']) {
  const image = vars.get(name);
  assert.deepEqual(dimensions(image), [16, 24]);
  assert.equal(image.cls, 'uint8');
  assert.notDeepEqual(image.re, vars.get('I').re);
}
assert(vars.get('Ia').re[0] > 70);
assert(vars.get('Ib').re[0] < 70);
assert.notDeepEqual(vars.get('J2').re, vars.get('J3').re);
console.log('ok   image processing and uploaded file formats');
