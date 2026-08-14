#!/usr/bin/env node

import sharp from "sharp";

const source = process.argv[2];
const destination = process.argv[3];
const magentaKey = process.argv.includes("--magenta");

if (!source || !destination) {
  console.error("Usage: node scripts/process-game-art.mjs <source> <destination>");
  process.exit(1);
}

const { data, info } = await sharp(source).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { width, height, channels } = info;
if (magentaKey) {
  const background = new Uint8Array(width * height);
  const chromaQueue = new Int32Array(width * height);
  let chromaHead = 0;
  let chromaTail = 0;
  const isMagentaBackdrop = (pixel) => {
    const offset = pixel * channels;
    const r = data[offset]; const g = data[offset + 1]; const b = data[offset + 2];
    return (r + b) / 2 - g > 10 && r > g * 1.32 && b > g * 1.25;
  };
  const chromaEnqueue = (pixel) => {
    if (pixel < 0 || pixel >= width * height || background[pixel] || !isMagentaBackdrop(pixel)) return;
    background[pixel] = 1; chromaQueue[chromaTail++] = pixel;
  };
  for (let x = 0; x < width; x++) { chromaEnqueue(x); chromaEnqueue((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { chromaEnqueue(y * width); chromaEnqueue(y * width + width - 1); }
  while (chromaHead < chromaTail) {
    const pixel = chromaQueue[chromaHead++]; const x = pixel % width;
    if (x > 0) chromaEnqueue(pixel - 1); if (x < width - 1) chromaEnqueue(pixel + 1);
    if (pixel >= width) chromaEnqueue(pixel - width); if (pixel < width * (height - 1)) chromaEnqueue(pixel + width);
  }
  for (let pixel = 0; pixel < width * height; pixel++) {
    if (background[pixel]) data[pixel * channels + 3] = 0;
  }
  await sharp(data, { raw: info }).png({ compressionLevel: 9 }).toFile(destination);
  console.log(`Removed ${chromaTail.toLocaleString()} connected magenta backdrop pixels from ${destination}`);
  process.exit(0);
}

const visited = new Uint8Array(width * height);
const queue = new Int32Array(width * height);
let head = 0;
let tail = 0;

function isBackdrop(pixel) {
  const offset = pixel * channels;
  const r = data[offset];
  const g = data[offset + 1];
  const b = data[offset + 2];
  return Math.min(r, g, b) >= 232 && Math.max(r, g, b) - Math.min(r, g, b) <= 9;
}

function enqueue(pixel) {
  if (pixel < 0 || pixel >= width * height || visited[pixel] || !isBackdrop(pixel)) return;
  visited[pixel] = 1;
  queue[tail++] = pixel;
}

for (let x = 0; x < width; x++) {
  enqueue(x);
  enqueue((height - 1) * width + x);
}
for (let y = 0; y < height; y++) {
  enqueue(y * width);
  enqueue(y * width + width - 1);
}

while (head < tail) {
  const pixel = queue[head++];
  const x = pixel % width;
  if (x > 0) enqueue(pixel - 1);
  if (x < width - 1) enqueue(pixel + 1);
  if (pixel >= width) enqueue(pixel - width);
  if (pixel < width * (height - 1)) enqueue(pixel + width);
}

for (let pixel = 0; pixel < visited.length; pixel++) {
  if (visited[pixel]) data[pixel * channels + 3] = 0;
}

await sharp(data, { raw: info }).png({ compressionLevel: 9 }).toFile(destination);
console.log(`Removed ${tail.toLocaleString()} connected backdrop pixels from ${destination}`);
