// Decode transposed attributes off the render thread. Each worker handles one
// batch at a time so we can transfer the resulting typed arrays without copying.
function unpack(bytes) {
  const source = new DataView(bytes);
  const header = source.getUint32(0, true);
  const groups = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, header)));
  let offset = 4 + header;
  const transfer = [];
  function read(Type, size, width) {
    const result = new Type(size * width);
    const stride = width * result.BYTES_PER_ELEMENT;
    const view = new Uint8Array(result.buffer);
    const lanes = new Uint8Array(bytes, offset, view.length);
    for (let k = 0; k < stride; k++) {
      for (let a = k, b = k * size; a < view.length; a += stride) view[a] = lanes[b++];
    }
    offset += view.length;
    transfer.push(view.buffer);
    return result;
  }
  for (const group of groups) {
    const n = group.vertices;
    const delta = read(Int32Array, n, 3);
    const pos = new Float32Array(delta.buffer);
    const m = 1 / group.grid;
    for (let i = 0, x = 0, y = 0, z = 0; i < pos.length; i += 3) {
      x += delta[i]; y += delta[i + 1]; z += delta[i + 2];
      pos[i] = x * m; pos[i + 1] = y * m; pos[i + 2] = z * m;
    }
    group.position = pos;
    group.oct = read(Int8Array, n, 2);
    group.surface = read(Uint16Array, n, 1);
    if (group.uv) group.coords = read(Int16Array, n, 2);
    const index = read(n < 65536 ? Uint16Array : Uint32Array, group.indices, 1);
    for (let i = 1; i < index.length; i++) index[i] += index[i - 1];
    group.index = index;
  }
  if (offset !== bytes.byteLength) throw new Error('The model data is incomplete.');
  return {groups, transfer};
}

async function load({name, url, unpacked}) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Unable to load ' + name);
  let ready = 0;
  let stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const raw = new Uint8Array(unpacked);
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    raw.set(value, ready);
    ready += value.length;
    if (ready % 1048576 < value.length) postMessage({name, progress: ready / unpacked});
  }
  if (ready !== unpacked) throw new Error('Try loading the model again.');
  const {groups, transfer} = unpack(raw.buffer);
  postMessage({name, groups}, transfer);
}
// PNGs and WebP sheets can otherwise block playback during an Auto upgrade.
async function layers({url, rows}) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not open texture sheet');
  const image = await createImageBitmap(await response.blob());
  const side = image.width / 4;
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d', {willReadFrequently:true});
  context.drawImage(image,0,0);
  image.close();
  const data = new Uint8Array(4 * rows * side * side * 4);
  for (let i=0;i<4*rows;i++) {
    const block = context.getImageData((i%4)*side,Math.floor(i/4)*side,side,side);
    data.set(block.data,i*side*side*4);
  }
  postMessage({pixels:data,side},[data.buffer]);
}
self.onmessage = ({data}) => {
  const task = data.rows ? layers : load;
  task(data).catch(e => postMessage({name:data.name, error: e.message}));
};
