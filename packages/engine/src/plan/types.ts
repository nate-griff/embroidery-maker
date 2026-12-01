// Units: 0.1 mm, y down, origin at the hoop center.
export type Command = 'stitch' | 'jump' | 'trim' | 'color' | 'stop' | 'end';
export interface StitchRecord {
  x: number;
  y: number;
  cmd: Command;
}
export type RGB = [number, number, number];
export interface Thread {
  rgb: RGB;
  name: string;
  brand?: string;
  catalog?: string;
}
export interface StitchPlan {
  records: StitchRecord[];
  threads: Thread[];
  name?: string;
}
// 'color' records sit between blocks; threads.length === number of blocks.
