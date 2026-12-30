// 워커와 메인 스레드가 같이 쓴다. three를 가져오지 않는다
async function bitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return createImageBitmap(await res.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
}

function read(bmp: ImageBitmap): ImageData {
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('2d canvas unavailable');
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return g.getImageData(0, 0, canvas.width, canvas.height);
}

// 2×2칸 흑백 그림을 RGBA 한 장으로 합친다
export function mergeQuadrants(
  src: Uint8ClampedArray | Uint8Array,
  side: number,
): Uint8Array<ArrayBuffer> {
  const n = side / 2;
  const out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    const top = y * side;
    const low = (y + n) * side;
    for (let x = 0; x < n; x++) {
      const o = (y * n + x) * 4;
      out[o] = src[(top + x) * 4] ?? 0;
      out[o + 1] = src[(top + x + n) * 4] ?? 0;
      out[o + 2] = src[(low + x) * 4] ?? 0;
      out[o + 3] = src[(low + x + n) * 4] ?? 0;
    }
  }
  return out;
}

export async function decodeDetail(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const img = read(await bitmap(url));
  return mergeQuadrants(img.data, img.width);
}

export async function decodeHue(url: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(read(await bitmap(url)).data.buffer);
}
