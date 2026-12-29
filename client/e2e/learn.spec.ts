import { test, expect } from '@playwright/test';

// The tutorial (/learn): the real tower and rules, a lesson per piece. Its
// moves are played in the unit tests (LearnScreen.test.tsx); here, that the
// page loads from the start page and draws its board in a real browser.

test('the start page leads to the tutorial, which draws its board and walks the pieces', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Shader programs linked: each step makes the board again, and its
  // materials are retired, not disposed, so a step links none. And the view
  // matrix last drawn with, which three.js hands every program: the only sight
  // of the camera from here, as this canvas publishes no __r3fState.
  await page.addInitScript(() => {
    const w = window as unknown as { __links: number; __view: number[] };
    w.__links = 0;
    const gl = WebGL2RenderingContext.prototype;
    const { linkProgram, getUniformLocation, uniformMatrix4fv } = gl;
    gl.linkProgram = function (program: WebGLProgram) {
      w.__links++;
      return linkProgram.call(this, program);
    };
    const views = new WeakSet<WebGLUniformLocation>();
    gl.getUniformLocation = function (program: WebGLProgram, name: string) {
      const location = getUniformLocation.call(this, program, name);
      if (location && name === 'viewMatrix') views.add(location);
      return location;
    };
    gl.uniformMatrix4fv = function (location, transpose, data, ...rest) {
      if (location && views.has(location)) w.__view = Array.from(data);
      return uniformMatrix4fv.call(this, location, transpose, data, ...rest);
    };
  });
  const links = () => page.evaluate(() => (window as unknown as { __links: number }).__links);
  // The side of the tower the camera stands at, in degrees round its axis
  const heading = () =>
    page.evaluate(() => {
      const view = (window as unknown as { __view: number[] }).__view;
      return (Math.atan2(view[2], view[10]) * 180) / Math.PI;
    });
  // The count once it has held still for a second (software rendering links slowly)
  const settledLinks = async () => {
    let last = -1;
    let still = 0;
    for (let i = 0; i < 120 && still < 4; i++) {
      const n = await links();
      still = n === last ? still + 1 : 0;
      last = n;
      await page.waitForTimeout(250);
    }
    return last;
  };

  await page.goto('/');
  await page.getByRole('button', { name: 'How to play' }).click();
  await expect(page).toHaveURL(/\/learn$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Setup' })).toBeVisible();
  await expect(page.getByTestId('learn-canvas')).toBeVisible();

  await page.getByRole('button', { name: 'Next: Rook' }).click();
  await expect(page).toHaveURL(/\/learn\/rook$/);
  await expect(page.getByTestId('learn-count')).toHaveAttribute('data-count', '12');
  // The first board's programs, linked in its first frames
  const linked = await settledLinks();

  await page.getByRole('button', { name: 'Unicorn', exact: true }).click();
  await expect(page).toHaveURL(/\/learn\/unicorn$/);
  await expect(page.getByText('New', { exact: true })).toBeVisible();
  await expect(page.getByTestId('learn-count')).toHaveAttribute('data-count', '16');

  await page.getByRole('button', { name: 'Next: Queen' }).click();
  await expect(page.getByTestId('learn-count')).toHaveAttribute('data-count', '52');

  await page.getByRole('button', { name: 'Pawn', exact: true }).click();
  // Black's pawn, mirroring White's, on the board as it stands
  await page.getByRole('button', { name: 'Next: Black' }).click();
  await expect(page.getByTestId('learn-count')).toHaveAttribute('data-count', '2');
  await page.getByRole('button', { name: 'Next: Capture' }).click();
  await expect(page.getByTestId('learn-count')).toHaveAttribute('data-count', '7');

  // A drag turns the view
  const before = await heading();
  const canvas = page.getByTestId('learn-canvas');
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.45, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await heading()) - before)).toBeGreaterThan(5);

  // Five steps later (each a board made again), no program linked anew
  expect(await settledLinks()).toBe(linked);

  // Only the game's canvas publishes the store e2e projects clicks through
  expect(await page.evaluate(() => '__r3fState' in window)).toBe(false);
  expect(errors).toEqual([]);
});

// Every lesson and step, at the sizes the card takes each of its layouts: the
// lesson's words never run into the foot (the count, Reset, Next), nor have
// to scroll above it, nothing runs past the card's sides, and the card stays
// in the window under Home. A test to a size, so that they share the workers:
// each opens eight pages, and each page draws its scene in software.
const CARD_SIZES = [
  [1280, 800], // beside the tower
  [1024, 768], // along the bottom, wide
  [390, 844], // a phone upright
  [320, 568], // a small phone upright
  [844, 390], // a phone on its side
  [568, 320], // a small phone on its side
] as const;

for (const [width, height] of CARD_SIZES) {
  test(`the card holds every lesson with room above its foot, at ${width}x${height}`, async ({
    page,
  }) => {
    const problems: string[] = [];
    await page.setViewportSize({ width, height });
    for (const lesson of ['', 'rook', 'bishop', 'unicorn', 'queen', 'king', 'knight', 'pawn']) {
      await page.goto(`/learn/${lesson}`);
      await expect(page.locator('.learn-card')).toBeVisible();
      // Measured in the page's own type, not the fallback it shows while that loads
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const steps = await page.locator('.learn-step').count();
      for (let i = 0; i < Math.max(steps, 1); i++) {
        if (steps) await page.locator('.learn-step').nth(i).click();
        const found = await page.evaluate(() => {
          const card = document.querySelector('.learn-card')!.getBoundingClientRect();
          const body = document.querySelector('.learn-body')!;
          let words = 0;
          for (const el of Array.from(body.querySelectorAll('p, figure')))
            words = Math.max(words, el.getBoundingClientRect().bottom);
          let foot = Infinity;
          for (const el of Array.from(document.querySelectorAll('.learn-foot > *')))
            foot = Math.min(foot, el.getBoundingClientRect().top);
          // Nothing in the card runs past its sides
          let spill = 0;
          for (const el of Array.from(
            document.querySelectorAll('.learn-menu, .learn-head > *, .learn-foot > *'),
          )) {
            const b = el.getBoundingClientRect();
            spill = Math.max(spill, b.right - card.right, card.left - b.left);
          }
          return {
            spill: Math.round(spill),
            room: Math.round(foot - words),
            scrolls: body.scrollHeight - body.clientHeight > 1,
            out: card.top < 56 || card.bottom > innerHeight,
          };
        });
        const at = `${width}x${height} ${lesson || 'setup'}${steps ? ` step ${i + 1}` : ''}`;
        if (found.room < 10) problems.push(`${at}: ${found.room} px over the foot`);
        if (found.scrolls) problems.push(`${at}: the lesson scrolls`);
        if (found.out) problems.push(`${at}: the card leaves the window`);
        if (found.spill > 0) problems.push(`${at}: ${found.spill} px past the card's side`);
      }
    }
    // The look's sliders, in the same card
    await page.getByRole('button', { name: 'Look', exact: true }).click();
    const boards = page.getByRole('slider', { name: 'Board transparency' });
    await boards.fill('65');
    await expect(page.getByRole('button', { name: 'Reset' })).toBeVisible();
    const look = await page.evaluate(() => {
      const card = document.querySelector('.learn-look')!.getBoundingClientRect();
      const rows = document.querySelector('.learn-sliders')!;
      let spill = 0;
      for (const el of Array.from(
        document.querySelectorAll('.learn-slider > *, .learn-look .learn-foot > *'),
      )) {
        const b = el.getBoundingClientRect();
        spill = Math.max(spill, b.right - card.right, card.left - b.left, b.bottom - card.bottom);
      }
      return {
        spill: Math.round(spill),
        scrolls: rows.scrollHeight - rows.clientHeight > 1,
        out: card.top < 56 || card.bottom > innerHeight,
      };
    });
    expect(look).toEqual({ spill: 0, scrolls: false, out: false });
    expect(problems).toEqual([]);
  });
}
