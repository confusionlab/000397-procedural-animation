import type { MotionContext } from '../../state/MotionContext';

/**
 * Level-2 coordinated behavior. Behaviors own shared coordination state
 * (phases, contact events, plans) and steer atoms through that state and
 * through the atoms' weights. They do not write bones.
 */
export interface Behavior {
  readonly id: string;
  readonly label: string;
  /** 0..1 how much this behavior currently drives the body (inspector). */
  readonly activity: number;
  initialize(ctx: MotionContext): void;
  update(ctx: MotionContext, dt: number): void;
}
