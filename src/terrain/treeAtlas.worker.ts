import { bakeTreeAtlas } from './treeForms';

const atlas = bakeTreeAtlas();
postMessage(atlas, { transfer: [atlas.data.buffer as ArrayBuffer] });
