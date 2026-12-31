import { WIDE_CELL, decodeWide } from '../format';
import { meshWide, rasterWide, type WideMesh, type WideRaster } from './raster';

export type WideReply =
  | { mesh: WideMesh; raster: WideRaster; box: [x0: number, z0: number, x1: number, z1: number] }
  | { failed: string };

const post = self as unknown as { postMessage(m: WideReply, transfer?: Transferable[]): void }; // DOM 타입의 self에는 워커용 postMessage가 없다

self.onmessage = async (e: MessageEvent<string>) => {
  try {
    const res = await fetch(e.data);
    if (!res.ok) throw new Error(`${res.status}`);
    const w = await decodeWide(new Uint8Array(await res.arrayBuffer()));
    const mesh = meshWide(w);
    const raster = rasterWide(w);
    post.postMessage(
      { mesh, raster, box: [w.x0, w.z0, w.x0 + w.cols * WIDE_CELL, w.z0 + w.rows * WIDE_CELL] },
      [
        mesh.position.buffer,
        mesh.normal.buffer,
        ...mesh.parts.map((p) => p.index.buffer),
        raster.data.buffer,
      ] as ArrayBuffer[],
    );
  } catch (err) {
    post.postMessage({ failed: err instanceof Error ? err.message : String(err) });
  }
};
