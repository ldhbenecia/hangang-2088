import { wallCatalog } from '../../neon/signWallCatalog';
import { planTileSigns, signBuffers, type SignJob, type TileSigns } from './plan';

export interface SignRequest {
  id: number;
  job: SignJob;
}
export interface SignReply {
  id: number;
  signs: TileSigns;
}

self.onmessage = (e: MessageEvent<SignRequest>) => {
  const signs = planTileSigns(e.data.job, wallCatalog());
  (self as unknown as { postMessage(m: SignReply, t: Transferable[]): void }).postMessage(
    { id: e.data.id, signs },
    signBuffers(signs),
  );
};
