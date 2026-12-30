import { decodeDetail, decodeHue } from './decode';

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ id: number; url: string; hue: boolean }>) => void) | null;
  postMessage: (m: unknown, transfer?: Transferable[]) => void;
};

scope.onmessage = ({ data: { id, url, hue } }) => {
  (hue ? decodeHue : decodeDetail)(url).then(
    (data) => scope.postMessage({ id, data }, [data.buffer]),
    (e: unknown) => scope.postMessage({ id, error: String(e) }),
  );
};
