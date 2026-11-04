import { Vector3 } from 'three';

export const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
export const mix = (from: number, to: number, weight: number): number => from + (to - from) * weight;
export const smoothstep = (value: number): number => { const amount = clamp(value, 0, 1); return amount * amount * (3 - 2 * amount); };
export const smootherstep = (value: number): number => { const amount = clamp(value, 0, 1); return amount ** 3 * (amount * (amount * 6 - 15) + 10); };
export const damp = (from: number, to: number, response: number, dt: number): number => mix(from, to, 1 - Math.exp(-response * dt));
export const angleDelta = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));
export const UP = new Vector3(0, 1, 0);

export class Spring {
  value = 0;
  velocity = 0;

  update(target: number, dt: number, stiffness: number, damping: number, mass: number): number {
    const acceleration = (stiffness * (target - this.value) - damping * this.velocity) / Math.max(mass, 0.1);
    this.velocity += acceleration * dt;
    this.value += this.velocity * dt;
    return this.value;
  }

  reset(value = 0): void { this.value = value; this.velocity = 0; }
}
