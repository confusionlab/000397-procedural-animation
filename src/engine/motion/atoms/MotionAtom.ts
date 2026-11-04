import type { BodyRegion } from '../../rig/HumanoidBones';
import type { ContributionBuffer } from '../composition/Contribution';
import type { MotionContext } from '../../state/MotionContext';

export type AtomCategory = 'locomotion' | 'posture' | 'secondary' | 'interaction' | 'behavior';

export type ContributionKind = 'joint' | 'pelvis' | 'effector' | 'orientation' | 'claim' | 'expression' | 'plan';

export interface ParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step?: number;
  default: number;
  description?: string;
}

/**
 * A motion atom: the smallest *meaningful, reusable* motion responsibility.
 *
 * Atoms read shared state from the MotionContext (gait phase, contacts,
 * intent, style) and write contributions. They must not mutate the skeleton.
 * Planner atoms may additionally refine shared coordination state during the
 * `plan` stage (e.g. step placement updates the swing-foot landing target);
 * that is the only sanctioned side effect and it is declared via 'plan'.
 */
export abstract class MotionAtom {
  abstract readonly id: string;
  abstract readonly label: string;
  abstract readonly category: AtomCategory;
  abstract readonly description: string;
  /** Anatomical regions this atom can influence. */
  abstract readonly regions: readonly BodyRegion[];
  /** What kinds of contributions it produces. */
  abstract readonly produces: readonly ContributionKind[];
  /** Default priority of its contributions (see Priority). */
  abstract readonly priority: number;
  /** Shared coordination state it depends on (documentation + inspector). */
  readonly uses: readonly string[] = [];

  enabled = true;
  /** User-facing blend weight in [0, 1+]. */
  weight = 1;
  readonly paramSpecs: ParamSpec[] = [];
  readonly params: Record<string, number> = {};
  /** 0..1 measure of how strongly the atom is acting this frame (inspector). */
  activity = 0;

  protected defineParams(specs: ParamSpec[]): void {
    for (const s of specs) {
      this.paramSpecs.push(s);
      this.params[s.key] = s.default;
    }
  }

  setParam(key: string, value: number): void {
    if (!(key in this.params)) throw new Error(`atom ${this.id} has no param ${key}`);
    this.params[key] = value;
  }

  /** Effective atom weight (0 when disabled). */
  get gain(): number {
    return this.enabled ? this.weight : 0;
  }

  initialize(_ctx: MotionContext): void {}

  /** Optional planning stage, run before any atom evaluates. */
  plan?(ctx: MotionContext, dt: number): void;

  abstract evaluate(ctx: MotionContext, dt: number, out: ContributionBuffer): void;

  reset(): void {}
}
