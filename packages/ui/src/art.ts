/**
 * Isometric hardware art (SVG, from the Mantis designs) and hotspot positions in % of the picture.
 * Vite turns each import into a URL.
 */
import motherboard from './art/motherboard.svg';
import motherboardLight from './art/motherboard_light.svg';
import cooling from './art/cooling.svg';
import coolingLight from './art/cooling_light.svg';
import cpu3d from './art/cpu3d.svg';
import memory3d from './art/memory3d.svg';
import gpu3d from './art/gpu3d.svg';
import storage3d from './art/storage3d.svg';
import network3d from './art/network3d.svg';
import power3d from './art/power3d.svg';
import bios3d from './art/bios3d.svg';
import laptop3d from './art/laptop3d.svg';
import system3d from './art/system3d.svg';
import positions from './art/positions.json';

export const ART = {
  motherboard: { dark: motherboard, light: motherboardLight },
  cooling: { dark: cooling, light: coolingLight },
  cpu: cpu3d,
  memory: memory3d,
  gpu: gpu3d,
  storage: storage3d,
  network: network3d,
  power: power3d,
  bios: bios3d,
  laptop: laptop3d,
  system: system3d,
  thermals: motherboard,
  positions: positions as unknown as Record<string, Record<string, [number, number]>>,
};
