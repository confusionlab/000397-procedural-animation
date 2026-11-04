import { ProceduralCharacter, type CharacterOptions } from './Character';
import { FlatTerrain, type Terrain } from './physics/Terrain';
import type { Seat } from './state/CharacterState';

/**
 * Container for multiple characters sharing terrain and props. Each
 * character runs its own fixed-step simulation with render interpolation.
 */
export class ProceduralWorld {
  readonly characters: ProceduralCharacter[] = [];
  readonly seats: Seat[] = [];
  paused = false;
  timeScale = 1;

  constructor(readonly terrain: Terrain = new FlatTerrain()) {}

  spawn(opts: CharacterOptions = {}): ProceduralCharacter {
    const c = new ProceduralCharacter({ terrain: this.terrain, seed: this.characters.length + 1, ...opts });
    this.characters.push(c);
    return c;
  }

  remove(c: ProceduralCharacter): void {
    const i = this.characters.indexOf(c);
    if (i >= 0) this.characters.splice(i, 1);
  }

  update(frameDt: number): void {
    for (const c of this.characters) {
      c.paused = this.paused;
      c.update(frameDt * this.timeScale);
    }
  }

  /** Advance every character by exactly one fixed tick (frame stepping). */
  stepOnce(): void {
    for (const c of this.characters) {
      c.step();
      c.alpha = 1;
      c.updateRenderPose();
    }
  }
}
