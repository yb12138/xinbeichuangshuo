import { expect, test, type Locator } from '@playwright/test'

test('frenzy moves the painted figure while keeping the printed title and border pinned', async ({ page }) => {
  await page.goto('/?skill-preview=berserker_frenzy')
  const control = page.getByRole('slider', { name: '演出进度' })
  const face = page.getByTestId('berserker-slash-portrait')
  await control.fill('35')
  await face.locator('img').evaluate(async (img: HTMLImageElement) => { await img.decode(); await document.fonts.ready })
  // Keep the frame still and compare the actual rendered poses during the read window.
  const ready = (await face.screenshot()).toString('base64')
  await control.fill('52')
  const posed = (await face.screenshot()).toString('base64')
  const pixels = await page.evaluate(async ([before, after]) => {
    async function read(png: string) {
      const img = new Image(); img.src = 'data:image/png;base64,' + png
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width; c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, c.width, c.height)
    }
    const [a, b] = await Promise.all([read(before!), read(after!)])
    function changed(x0: number, y0: number, x1: number, y1: number) {
      let moved = 0, total = 0
      for (let y = Math.ceil(a.height * y0); y < a.height * y1; y++) {
        for (let x = Math.ceil(a.width * x0); x < a.width * x1; x++) {
          const offset = 4 * (y * a.width + x)
          const difference = [0, 1, 2].reduce((sum, channel) => sum + Math.abs(a.data[offset + channel]! - b.data[offset + channel]!), 0)
          if (difference > 24) moved++
          total++
        }
      }
      return moved / total
    }
    return { head: changed(.47, .06, .7, .27), armor: changed(.39, .27, .77, .56), printed: changed(.06, .04, .28, .23) }
  }, [ready, posed])
  expect(pixels.head).toBeGreaterThan(.15)
  expect(pixels.armor).toBeGreaterThan(.1)
  expect(pixels.printed).toBeLessThan(.025)
  await page.getByRole('checkbox', { name: '减弱动态' }).check()
  await expect(face).toHaveAttribute('data-pose', 'ready')
  await expect(face.locator('[data-part="weapon"]')).toHaveCount(0)
  await expect(page.locator('.tabletop-fx__trail')).toHaveCount(0)
})

async function swordPose(board: Locator) {
  return board.getByTestId('berserker-slash-portrait').evaluate(rig => {
    const svg = rig.querySelector('svg')!
    const toIllustration = svg.getScreenCTM()!.inverse()
    function position(part: 'blade-tip' | 'grip') {
      const point = rig.querySelector<SVGCircleElement>(`circle[data-part="${part}"]`)!
      const screen = new DOMPoint(point.cx.baseVal.value, point.cy.baseVal.value).matrixTransform(point.getScreenCTM()!)
      return screen.matrixTransform(toIllustration)
    }
    const tip = position('blade-tip'), grip = position('grip')
    const frame = svg.viewBox.baseVal
    return {
      pose: rig.getAttribute('data-pose'), tipX: tip.x / frame.width, tipY: tip.y / frame.height,
      dx: (tip.x - grip.x) / frame.width, dy: (tip.y - grip.y) / frame.height,
    }
  })
}

for (const viewport of [{ width: 1366, height: 768 }, { width: 1024, height: 560 }]) {
  test(`Berserker paints Fury in the enlarged portrait and completes a sword stroke at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/?skill-preview=berserker_frenzy')
    const board = page.getByTestId('preview-board')
    const progress = page.getByRole('slider', { name: '演出进度' })
    await progress.fill('64')
    const inPortrait = board.locator('.tabletop-face .tabletop-face__local-ink .tabletop-fx__stamp[data-anchor="portrait"]')
    await expect(inPortrait.locator('[data-brush="rising-fury"]')).toBeVisible()
    expect(await inPortrait.evaluate(mark => {
      const face = mark.closest('.tabletop-face')!.getBoundingClientRect()
      const center = (mark as SVGGraphicsElement).getScreenCTM()!
      return center.e > face.left && center.e < face.right && center.f > face.top && center.f < face.bottom
    })).toBe(true)
    await expect(board.locator('.tabletop-fx__stamp[data-anchor="seat"], .tabletop-fx__trail')).toHaveCount(0)

    await page.goto('/?skill-preview=berserker_frenzy&move=attack')
    await expect(board.locator('[data-kind="attack"]')).toBeVisible()
    await expect(board.locator('[data-duel-card="source"] [data-testid="berserker-slash-portrait"]')).toBeVisible()
    await expect(board.locator('[data-duel-card="target"] [data-testid="tabletop-target-art"]')).toHaveAttribute('src','/characters/art/archer.webp')
    async function poseAt(at: number) {
      await progress.fill(String(at))
      return swordPose(board)
    }
    const ready = await poseAt(0)
    const raised = await poseAt(51)
    const cutting = await poseAt(68)
    const recovered = await poseAt(96)
    expect(raised.pose).toBe('raise')
    // The repainted base sword is already diagonal. Measure how far it
    // rotates about the fist, independently of the cropped frame's aspect ratio.
    function rotation(a: typeof ready, b: typeof ready) {
      return Math.abs(Math.atan2(a.dx*b.dy - a.dy*b.dx, a.dx*b.dx + a.dy*b.dy)) * 180 / Math.PI
    }
    expect(raised.dy).toBeLessThan(ready.dy)
    expect(rotation(ready, raised)).toBeGreaterThan(22)
    expect(rotation(raised, cutting)).toBeGreaterThan(90)
    expect(cutting.dy).toBeGreaterThan(raised.dy + .2)
    expect(Math.hypot(cutting.tipX - raised.tipX, cutting.tipY - raised.tipY)).toBeGreaterThan(.4)
    expect(recovered.pose).toBe('recover')
    expect(Math.hypot(recovered.dx - ready.dx, recovered.dy - ready.dy)).toBeLessThan(.1)

    await page.getByRole('checkbox', { name: '减弱动态' }).check()
    const still = board.getByTestId('berserker-slash-portrait')
    for (const at of [51, 68]) {
      await progress.fill(String(at))
      await expect(still).toHaveAttribute('data-pose', 'ready')
      await expect(still.locator('[data-part="weapon"]')).toHaveCount(0)
      await expect(still.locator('img')).toBeVisible()
    }
    await expect(board.locator('.tabletop-fx__trail')).toHaveCount(0)
  })
}
