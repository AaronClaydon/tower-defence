#!/usr/bin/env node

import sharp from "sharp";

for (const filename of process.argv.slice(2)) {
  const { data, info } = await sharp(filename).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixels = info.width * info.height;
  const background = new Uint8Array(pixels);
  const queue = new Int32Array(pixels);
  let head = 0, tail = 0;

  const add = (index) => {
    if (background[index]) return;
    const offset = index * 3;
    const r = data[offset], g = data[offset + 1], b = data[offset + 2];
    if (Math.min(r, g, b) < 220 || Math.max(r, g, b) - Math.min(r, g, b) > 18) return;
    background[index] = 1;
    queue[tail++] = index;
  };

  for (let x = 0; x < info.width; x++) { add(x); add((info.height - 1) * info.width + x); }
  for (let y = 0; y < info.height; y++) { add(y * info.width); add(y * info.width + info.width - 1); }
  while (head < tail) {
    const index = queue[head++], x = index % info.width, y = Math.floor(index / info.width);
    if (x) add(index - 1);
    if (x + 1 < info.width) add(index + 1);
    if (y) add(index - info.width);
    if (y + 1 < info.height) add(index + info.width);
  }

  const rgba = Buffer.alloc(pixels * 4);
  for (let index = 0; index < pixels; index++) {
    const source = index * 3, target = index * 4;
    rgba[target] = data[source]; rgba[target + 1] = data[source + 1]; rgba[target + 2] = data[source + 2];
    rgba[target + 3] = background[index] ? 0 : 255;
  }
  await sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toFile(`${filename}.alpha.png`);
}
