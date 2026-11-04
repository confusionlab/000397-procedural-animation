import { Vec3 } from '../math/Vec3';

/** Ground query interface. The prototype uses a flat plane. */
export interface Terrain {
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, out: Vec3): Vec3;
}

export class FlatTerrain implements Terrain {
  constructor(public height = 0) {}
  heightAt(): number {
    return this.height;
  }
  normalAt(_x: number, _z: number, out: Vec3): Vec3 {
    return out.set(0, 1, 0);
  }
}
