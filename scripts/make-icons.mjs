import { readFileSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const mark = readFileSync(new URL('../client/public/favicon.svg', import.meta.url), 'utf8');

function render(svg, size, file) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(new URL(file, import.meta.url), png);
}

render(mark, 192, '../client/public/icon-192.png');
render(mark, 512, '../client/public/icon-512.png');

const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#12141c"/>
  <g transform="translate(64 64) scale(6)">${mark.replace(/<\/?svg[^>]*>/g, '')}</g>
</svg>`;
render(maskable, 512, '../client/public/icon-maskable-512.png');
console.log('Wrote PWA icons.');
