import { generateLayout } from '../city/generate';
import { setLayout } from '../city/layout';
import { packLife } from './streetLifeData';
import { planStreetLife } from './walkers';

self.onmessage = (e: MessageEvent<{ seed: number }>) => {
  const layout = generateLayout(e.data.seed);
  setLayout(layout);
  const life = packLife(planStreetLife(layout));
  const { people, robots } = life;
  postMessage(life, {
    transfer: [people.data, people.spot, people.waits, ...Object.values(robots)].map(
      (a) => a.buffer,
    ),
  });
};
