import { ProceduralCharacter, type CharacterOptions } from '../src/engine/Character';
import { Vec3 } from '../src/engine/math/Vec3';

export function makeCharacter(opts: CharacterOptions = {}): ProceduralCharacter {
  return new ProceduralCharacter(opts);
}

export function run(c: ProceduralCharacter, seconds: number, each?: (c: ProceduralCharacter) => void): void {
  const n = Math.round(seconds / c.fixedDt);
  for (let i = 0; i < n; i++) {
    c.step();
    each?.(c);
  }
}

/** Max planted-foot slip (m) observed while running a scenario. */
export function maxSlip(c: ProceduralCharacter, seconds: number, each?: (c: ProceduralCharacter) => void): number {
  let m = 0;
  run(c, seconds, (cc) => {
    each?.(cc);
    m = Math.max(m, cc.diagnostics.slip[0], cc.diagnostics.slip[1]);
  });
  return m;
}

export const v = (x: number, y: number, z: number) => new Vec3(x, y, z);
