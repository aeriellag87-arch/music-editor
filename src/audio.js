// The one audio context and player. Browsers only start audio after the page is touched, so it's made on first use.
import { Player } from './engine/player.js';
import { app } from './state.js';

let ac = null,
  player = null;
export function audio() {
  if (!ac) {
    ac = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    player = new Player(ac);
    player.load(app.song);
  }
  if (ac.state === 'suspended') ac.resume();
  return player;
}
export const playerIfAny = () => player;
export const audioCtx = () => ac;
