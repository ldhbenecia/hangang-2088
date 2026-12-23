import { setLayout, type Layout } from '../city/layout';
import { packLife } from './streetLifeData';
import { planStreetLife } from './walkers';

self.onmessage = (e: MessageEvent<Layout>) => {
  setLayout(e.data);
  const life = packLife(planStreetLife(e.data));
  const { people, robots } = life;
  postMessage(life, {
    transfer: [people.data, people.spot, people.waits, ...Object.values(robots)].map(
      (a) => a.buffer,
    ),
  });
};
