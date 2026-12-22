/** Calcula os sons fora da linha principal, para o menu não engasgar. */
import { render } from './synth.js';

onmessage = ({ data }) => {
  for (const name of data) {
    const channels = render(name);
    postMessage({ name, channels }, channels.map((c) => c.buffer));
  }
};
