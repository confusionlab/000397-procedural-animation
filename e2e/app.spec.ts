import { expect, test, type Page } from '@playwright/test';

type Snapshot = {
  tick: number;
  speed: number;
  mode: string;
  runBlend: number;
  steps: number;
  peakSlip: number;
  ikRightArm: number;
  armSwingEnabled: boolean;
  sitPhase: string;
  finite: boolean;
  demoDone: boolean;
  demoPeakSlip: number;
};

async function snap(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const a = (window as any).__app;
    const c = a.character;
    return {
      tick: c.state.tick,
      speed: c.state.root.speed,
      mode: c.state.mode,
      runBlend: c.state.locomotion.runBlend,
      steps: c.state.locomotion.stepsTaken,
      peakSlip: c.diagnostics.peakSlip,
      ikRightArm: c.state.ikWeight.rightArm,
      armSwingEnabled: c.atom('armSwing').enabled,
      sitPhase: c.sitting.phase,
      finite: c.pose.isFinite(),
      demoDone: !!a.demo?.done,
      demoPeakSlip: a.demo?.peakSlip ?? -1,
    };
  });
}

async function simulate(page: Page, seconds: number) {
  await page.evaluate((s) => (window as any).__app.simulate(s), seconds);
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__app?.character?.state.tick > 0);
});

test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('renders the scene, mannequin and UI', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Atomic Procedural Human' })).toBeVisible();
  await expect(page.getByTestId('hud')).toContainText('locomotion');
  await expect(page.locator('.insp-row')).toHaveCount(31);
  // The WebGL canvas actually draws something (not a blank clear color).
  const lit = await page.evaluate(() => {
    const cv = document.querySelector('#viewport canvas') as HTMLCanvasElement;
    const gl = cv.getContext('webgl2') as WebGL2RenderingContext;
    const px = new Uint8Array(4 * 64 * 64);
    gl.readPixels(Math.floor(cv.width / 2) - 32, Math.floor(cv.height / 2) - 32, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const set = new Set<number>();
    for (let i = 0; i < px.length; i += 4) set.add((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]);
    return set.size;
  });
  expect(lit).toBeGreaterThan(20);
  await page.screenshot({ path: 'test-results/idle.png' });
});

test('walk, run and stop from the locomotion controls with locked feet', async ({ page }) => {
  await page.getByTestId('mode-walk').click();
  await simulate(page, 4);
  let s = await snap(page);
  expect(s.speed).toBeGreaterThan(1.2);
  expect(s.runBlend).toBe(0);
  await page.getByTestId('mode-run').click();
  await simulate(page, 5);
  s = await snap(page);
  expect(s.speed).toBeGreaterThan(3.3);
  expect(s.runBlend).toBeGreaterThan(0.99);
  await page.screenshot({ path: 'test-results/run.png' });
  await page.getByTestId('mode-idle').click();
  await simulate(page, 5);
  s = await snap(page);
  expect(s.speed).toBeLessThan(0.02);
  expect(s.steps).toBeGreaterThan(15);
  expect(s.peakSlip).toBeLessThan(0.002);
  expect(s.finite).toBe(true);
});

test('pause and frame stepping', async ({ page }) => {
  await page.getByTestId('mode-walk').click();
  await page.getByTestId('pause').click();
  const a = await snap(page);
  await page.waitForTimeout(300);
  const b = await snap(page);
  expect(b.tick).toBe(a.tick);
  await page.getByTestId('step').click();
  await page.getByTestId('step').click();
  const c = await snap(page);
  expect(c.tick).toBe(a.tick + 2);
  await expect(page.getByTestId('hud')).toContainText('PAUSED');
});

test('phase-3 composition demo: walk + gaze + arm swing + energy + speed + hand FK↔IK', async ({ page }) => {
  await page.getByTestId('demo').click();
  let maxIk = 0;
  for (let i = 0; i < 18; i++) {
    await simulate(page, 1);
    maxIk = Math.max(maxIk, (await snap(page)).ikRightArm);
  }
  const s = await snap(page);
  expect(s.demoDone).toBe(true);
  expect(maxIk).toBeGreaterThan(0.99); // the hand went to IK...
  expect(s.ikRightArm).toBeLessThan(0.01); // ...and back to FK
  expect(s.demoPeakSlip).toBeGreaterThanOrEqual(0);
  expect(s.demoPeakSlip).toBeLessThan(0.002);
  await expect(page.getByTestId('hud')).toContainText('done');
});

test('atom inspector toggles and style controls drive the engine', async ({ page }) => {
  await page.locator('.insp-row[data-atom="armSwing"] input[type=checkbox]').uncheck();
  expect((await snap(page)).armSwingEnabled).toBe(false);
  await page.getByTestId('style-preset').selectOption('Energetic');
  const energy = await page.evaluate(() => (window as any).__app.character.style.energy);
  expect(energy).toBeGreaterThan(0.9);
});

test('reach toggle moves the hand into IK and sitting works', async ({ page }) => {
  await page.getByTestId('reach-right').check();
  await simulate(page, 1.5);
  expect((await snap(page)).ikRightArm).toBeGreaterThan(0.99);
  await page.getByTestId('reach-right').uncheck();
  await simulate(page, 1.5);
  expect((await snap(page)).ikRightArm).toBeLessThan(0.01);
  await page.getByTestId('sit').click();
  await simulate(page, 12);
  const s = await snap(page);
  expect(s.sitPhase).toBe('seated');
  expect(s.mode).toBe('sitting');
  await page.screenshot({ path: 'test-results/seated.png' });
});
