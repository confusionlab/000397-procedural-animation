import { ProceduralCharacter } from './engine/Character';
import { DemoControls } from './demo/controls';
import { Laboratory } from './demo/scene/Laboratory';
import './demo/style.css';
import { HumanSkin } from './demo/character/HumanSkin';

declare global {
  interface Window {
    __ATOMIC__: {
      character: ProceduralCharacter;
      ui: DemoControls;
      laboratory: Laboratory;
      diagnostics(): {
        time: number; ticks: number; speed: number; contactError: number; contacts: number;
        phase: number; desiredSpeed: number; finite: boolean;
        renderer: { frame: number; calls: number; triangles: number; points: number; lines: number };
      };
    };
  }
}

const human = await HumanSkin.load().catch((error: unknown) => {
  const app = document.getElementById('app');
  if (app) app.textContent = `Human model could not load. Reload to retry. ${String(error)}`;
  throw error;
});
const character = new ProceduralCharacter(human.createDriver());
let laboratory: Laboratory;
const ui = new DemoControls(character, {
  reset: () => window.location.reload(),
  step: () => character.step(),
  home: () => laboratory.home(),
  importVRM: async file => laboratory.importVRM(file),
});

try {
  laboratory = new Laboratory(character, ui, human);
  ui.setMessage('All systems ready · calibrated procedural gait');
  let previous = performance.now();
  const render = (now: number): void => {
    const dt = Math.min((now - previous) / 1000, 0.25);
    previous = now;
    if (!ui.paused) { character.update(dt); character.interpolate(); }
    laboratory.update(ui.paused ? 0 : dt);
    ui.update(dt * 1000);
    requestAnimationFrame(render);
  };
  requestAnimationFrame(render);
  window.addEventListener('pagehide', () => laboratory.dispose(), { once: true });
  Object.assign(window, {
    __ATOMIC__: {
      character, ui, laboratory,
      diagnostics: () => ({
        time: character.time, ticks: character.ticks, speed: character.gait.velocity.length(),
        contactError: character.contactError, contacts: character.balance.supportCount,
        phase: character.gait.phase, desiredSpeed: character.gait.desiredSpeed,
        finite: Object.values(character.rig.bones).every(bone => [...bone.position.toArray(), ...bone.quaternion.toArray()].every(Number.isFinite)),
        renderer: laboratory.renderer.info.render,
      }),
    },
  });
} catch (error) {
  ui.paused = true;
  ui.setMessage(`Renderer unavailable: ${error instanceof Error ? error.message : error}`, true);
}
