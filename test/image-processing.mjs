import assert from 'node:assert/strict';
import { decode, encode } from 'fast-png';
import UTIF from 'utif';
import jpeg from 'jpeg-js';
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

const jpegFile = jpeg.encode({ width: 1, height: 1, data: Uint8Array.of(50, 110, 170, 255) }, 100);
const third = makeEngine({ 'photo.jpg': jpegFile.data, 'stack.mat': writeMat([['D', stack]]) });
assert.equal(third.script('windows_lines', "load stack\r\nS=D(:,:,1,end);\r\n"), '');
assert.equal(third.I.base.vars.get('S').re[0], 32);
assert.equal(third.run(`
  RGB=imread('photo.jpg'); Photo=im2uint8(rgb2gray(RGB));
  Unit=mat2gray([20 50 80],[20 80]); Scaled=im2uint8(Unit);
  A=uint8([0 0 0; 0 90 0; 0 0 0]);
  Mean=imfilter(A,fspecial('average',3),'replicate');
  Edges=imfilter(uint8([100 100;100 100]),fspecial('average',[3 3]),'replicate');
  Median=medfilt2(uint8([10 10 10;10 255 10;10 10 10]));
  Even=medfilt2(uint8([4 5;4 5]),[2 2]);
  Salt=imnoise(A,'salt & pepper',1);
  Clean=imnoise(A,'salt & pepper',0);
  Offset=imnoise(A,'gaussian',0.2,0);
`), '');
const session3 = third.I.base.vars;
assert.deepEqual(dimensions(session3.get('RGB')), [1, 1, 3]);
assert(Math.abs(session3.get('Photo').re[0] - 99) <= 2);
assert.deepEqual([...session3.get('Scaled').re], [0, 128, 255]);
assert(session3.get('Mean').re.every(x => x === 10));
assert(session3.get('Edges').re.every(x => x === 100));
assert.deepEqual([...session3.get('Median').re], [0, 10, 0, 10, 10, 10, 0, 10, 0]);
assert.equal(session3.get('Even').re[0], 4);
assert(session3.get('Salt').re.every(x => x === 0 || x === 255));
assert.deepEqual(session3.get('Clean').re, session3.get('A').re);
assert.equal(session3.get('Offset').re[4], 141);
console.log('ok   image denoising and spatial filters');

let mappedFigures;
third.I.host.plot = payload => { mappedFigures = payload.figures; };
assert.equal(third.run(`
  figure; imshow(uint8([0 1 2]),[1 0 0;0 1 0;0 0 1]);
  figure; imshow(uint8([20 50 80]),[]); colormap gray;
  figure; imshow(uint8([20 50 80]),[]); colormap jet; colorbar;
  figure; imshow(uint8([20 50 80])); colormap jet; colorbar;
`), '');
third.I.flushPlots();
const [indexed, gray, jet, defaultRange] = mappedFigures.map(fig => figureToPlotly(fig).data[0]);
assert.deepEqual(indexed.z, [[0, 1, 2]]);
assert.deepEqual([indexed.zmin, indexed.zmax], [-0.5, 2.5]);
assert.deepEqual(indexed.colorscale.map(entry => entry[1]), [
  'rgb(255,0,0)', 'rgb(255,0,0)', 'rgb(0,255,0)', 'rgb(0,255,0)', 'rgb(0,0,255)', 'rgb(0,0,255)',
]);
assert.deepEqual(gray.colorscale, [[0, '#000'], [1, '#fff']]);
assert.deepEqual([gray.zmin, gray.zmax, gray.showscale], [20, 80, false]);
assert.deepEqual([jet.colorscale, jet.zmin, jet.zmax, jet.showscale], ['Jet', 20, 80, true]);
assert.deepEqual([defaultRange.colorscale, defaultRange.zmin, defaultRange.zmax], ['Jet', 0, 255]);
console.log('ok   indexed images, colormaps, and image colorbars');
