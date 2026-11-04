import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { Mesh } from 'three';

async function slider(page: Page, name: string, value: number): Promise<void> {
  await page.getByRole('slider', { name, exact: true }).fill(String(value));
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__ATOMIC__?.diagnostics().renderer.calls > 0);
});

test('renders a real humanoid and advances a finite procedural pose without browser errors', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Movement from coordinated rules.' })).toBeVisible();
  await expect(page.getByTestId('scene-canvas')).toBeVisible();
  await expect(page.getByTestId('status')).toContainText('All systems ready');
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__?.diagnostics().ticks ?? 0)).toBeGreaterThan(30);
  const diagnostics = await page.evaluate(() => window.__ATOMIC__.diagnostics());
  expect(diagnostics.finite).toBe(true);
  expect(diagnostics.renderer.triangles).toBeGreaterThan(1000);
  expect(diagnostics.contactError).toBeLessThan(0.001);
  expect(errors).toEqual([]);
  await testInfo.attach('motion-laboratory', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
});

test('changes locomotion from idle to run with flight and world-locked contact', async ({ page }) => {
  await page.getByRole('button', { name: 'Idle at 0 meters per second' }).click();
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__.diagnostics().speed)).toBeLessThan(0.005);
  await page.getByRole('button', { name: 'Run at 3.4 meters per second' }).click();
  await expect(page.getByTestId('speed-value')).toContainText('3.4');
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__.diagnostics().speed), { timeout: 8000 }).toBeGreaterThan(3.3);
  const result = await page.evaluate(() => {
    const { character, ui } = window.__ATOMIC__;
    ui.paused = true;
    let flight = 0, maxError = 0;
    for (let tick = 0; tick < 600; tick++) {
      character.step();
      if (character.balance.supportCount === 0) flight++;
      maxError = Math.max(maxError, character.contactError);
    }
    return { flight, maxError, finite: window.__ATOMIC__.diagnostics().finite };
  });
  expect(result.flight).toBeGreaterThan(10);
  expect(result.maxError).toBeLessThan(0.001);
  expect(result.finite).toBe(true);
});

test('composes walking, gaze, style changes and live hand IK/FK', async ({ page }) => {
  await page.getByRole('tab', { name: 'Rig', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Track gaze target', exact: true }).check();
  await slider(page, 'Gaze target X', -1.2);
  await page.getByRole('button', { name: 'Reach with left hand' }).click();
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__.character.limbs.leftHand.influence)).toBeGreaterThan(0.9);
  await page.getByRole('tab', { name: 'Motion', exact: true }).click();
  await slider(page, 'Energy', 0.9);
  await slider(page, 'Arm swing', 0.35);
  await slider(page, 'Desired speed', 1.8);
  const state = await page.evaluate(() => {
    const { character } = window.__ATOMIC__;
    return { gaze: character.gazeEnabled, energy: character.style.energy, arm: character.parameters.armSwing, speed: character.gait.desiredSpeed, hand: character.limbs.leftHand.requested };
  });
  expect(state).toEqual({ gaze: true, energy: 0.9, arm: 0.35, speed: 1.8, hand: 1 });
  await page.getByRole('tab', { name: 'Rig', exact: true }).click();
  await slider(page, 'Left hand IK', 0);
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__.character.limbs.leftHand.influence)).toBeLessThan(0.01);
  expect(await page.evaluate(() => window.__ATOMIC__.diagnostics().contactError)).toBeLessThan(0.001);
});

test('pauses, single-steps and resumes with keyboard controls', async ({ page }) => {
  await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
  const ticks = await page.evaluate(() => window.__ATOMIC__.character.ticks);
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.__ATOMIC__.character.ticks)).toBe(ticks);
  await page.getByRole('button', { name: 'Step simulation one fixed frame' }).click();
  expect(await page.evaluate(() => window.__ATOMIC__.character.ticks)).toBe(ticks + 1);
  await page.locator('h1').click();
  await page.keyboard.press('.');
  expect(await page.evaluate(() => window.__ATOMIC__.character.ticks)).toBe(ticks + 2);
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__.character.ticks)).toBeGreaterThan(ticks + 2);
});

test('inspects atom weights and scene diagnostics', async ({ page }) => {
  await page.getByRole('tab', { name: /Atoms/ }).click();
  await page.getByRole('checkbox', { name: 'Breathing', exact: true }).uncheck();
  expect(await page.evaluate(() => window.__ATOMIC__.character.atoms.find(atom => atom.id === 'breathing')!.enabled)).toBe(false);
  await page.getByRole('checkbox', { name: 'Breathing', exact: true }).check();
  await slider(page, 'Breathing weight', 0.25);
  expect(await page.evaluate(() => window.__ATOMIC__.character.atoms.find(atom => atom.id === 'breathing')!.weight)).toBe(0.25);
  await page.getByRole('tab', { name: 'Rig', exact: true }).click();
  for (const name of ['Skeleton', 'Joint axes', 'Center of mass', 'Support geometry']) await page.getByRole('checkbox', { name, exact: true }).check();
  expect(await page.evaluate(() => window.__ATOMIC__.ui.debug)).toMatchObject({ skeleton: true, axes: true, com: true, support: true });
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__.laboratory.skeleton.visible)).toBe(true);
});

test('selects and drags a hand target into a persistent world anchor', async ({ page }) => {
  await page.getByRole('tab', { name: 'Rig', exact: true }).click();
  await page.getByRole('button', { name: 'Reach with left hand' }).click();
  await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
  const point = await page.evaluate(() => {
    const { character, laboratory } = window.__ATOMIC__;
    const target = character.interactions.targets.leftHand.clone().project(laboratory.camera);
    const bounds = laboratory.renderer.domElement.getBoundingClientRect();
    return { x: bounds.x + (target.x + 1) * bounds.width / 2, y: bounds.y + (1 - target.y) * bounds.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__.laboratory.transform.object?.name)).toBe('leftHand');
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const handle = await page.evaluate(() => {
    const { laboratory, character } = window.__ATOMIC__;
    let result: { x: number; y: number; original: number } | undefined;
    laboratory.transform.getHelper().traverse(child => {
      if (result || child.name !== 'X' || child.type !== 'Mesh') return;
      for (let ancestor = child; ancestor; ancestor = ancestor.parent!) if (!ancestor.visible) return;
      const mesh = child as Mesh;
      mesh.geometry.computeBoundingBox();
      const position = mesh.geometry.boundingBox!.getCenter(character.interactions.targets.leftHand.clone()).applyMatrix4(child.matrixWorld).project(laboratory.camera);
      const bounds = laboratory.renderer.domElement.getBoundingClientRect();
      result = { x: bounds.x + (position.x + 1) * bounds.width / 2, y: bounds.y + (1 - position.y) * bounds.height / 2, original: character.interactions.targets.leftHand.x };
    });
    return result;
  });
  expect(handle).toBeDefined();
  await page.mouse.move(handle!.x, handle!.y);
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__.laboratory.transform.axis)).toBe('X');
  await page.mouse.down();
  await page.mouse.move(handle!.x + 50, handle!.y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__.ui.targetMode)).toBe('anchor');
  const target = await page.evaluate(() => window.__ATOMIC__.character.interactions.targets.leftHand.x);
  expect(Math.abs(target - handle!.original)).toBeGreaterThan(0.03);
});

test('rejects invalid VRM imports without losing the current mannequin', async ({ page }) => {
  await page.getByRole('tab', { name: 'Rig', exact: true }).click();
  await page.getByLabel('Import a humanoid VRM file').setInputFiles({ name: 'invalid.vrm', mimeType: 'application/octet-stream', buffer: Buffer.from('not a VRM') });
  await expect(page.getByTestId('status')).toContainText('Import failed');
  expect(await page.evaluate(() => window.__ATOMIC__.diagnostics().finite)).toBe(true);
  expect(await page.evaluate(() => window.__ATOMIC__.laboratory.mannequin.root.visible)).toBe(true);
});

test('works on a phone viewport without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Toggle motion controls', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Toggle motion controls', exact: true }).click();
  await page.getByRole('button', { name: 'Idle at 0 meters per second' }).click();
  expect(await page.evaluate(() => window.__ATOMIC__.character.gait.desiredSpeed)).toBe(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
  await expect(page.getByTestId('scene-canvas')).toBeVisible();
});

test('compares actual CMU capture without changing the paused procedural pose', async ({ page }) => {
  await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
  const pose = () => page.evaluate(() => [...window.__ATOMIC__.character.rig.rest.keys()].map(name => window.__ATOMIC__.character.rig.bone(name).quaternion.toArray()));
  const before = await pose();
  const compare = page.locator('.walk-reference-toggle');
  await compare.click();
  await expect(compare).toHaveAttribute('aria-pressed', 'true');
  const reference = await page.evaluate(() => {
    const display = window.__ATOMIC__.laboratory.scene.getObjectByName('CMU35-01-reference');
    return { visible: display?.visible, pieces: display?.children.length };
  });
  expect(reference.visible).toBe(true);
  expect(reference.pieces).toBeGreaterThan(0);
  expect(await pose()).toEqual(before);
  await compare.click();
  await expect(compare).toHaveAttribute('aria-pressed', 'false');
});

test('shows two skinned humans and switches to the running capture with Run', async ({ page }) => {
  await page.locator('.walk-reference-toggle').click();
  await expect(page.locator('.walk-reference-toggle')).toContainText('CMU walk 35/01');
  const skins = await page.evaluate(() => {
    const count = (root: import('three').Object3D) => {
      let count = 0; root.traverse(o => { if ((o as import('three').SkinnedMesh).isSkinnedMesh) count++; }); return count;
    };
    const lab = window.__ATOMIC__.laboratory;
    return [count(lab.mannequin.root), count(lab.scene.getObjectByName('CMU35-01-reference')!)];
  });
  expect(skins[0]).toBeGreaterThan(0); expect(skins[1]).toBe(skins[0]);
  await page.getByRole('button', { name: 'Run at 3.4 meters per second' }).click();
  await expect(page.locator('.walk-reference-toggle')).toContainText('CMU run 35/17');
  await expect.poll(() => page.evaluate(() => window.__ATOMIC__.character.gait.gait.duty)).toBeLessThan(.3);
  await page.getByRole('button', { name: 'Walk at 1.2 meters per second' }).click();
  await expect(page.locator('.walk-reference-toggle')).toContainText('CMU walk 35/01');
});
