import { expect, test } from '@playwright/test'

test('the painted leading edge stays on the moving weapon in attacks, counters and both cutting skills', async ({ page }) => {
  for (const [query, brush, tipX, tipY] of [
    ['berserker_frenzy&move=attack', 'sweeping-steel', 60, -33],
    ['berserker_frenzy&move=counter', 'returning-steel', 60, -33],
    ['berserker_tear', 'rending-cleft', 62, -35],
    ['blood_blade', 'crimson-afterimage', 63, -37],
  ] as const) {
    await page.goto('/?skill-preview=' + query)
    for (const at of [58, 63, 68, 73]) {
      await page.getByRole('slider').fill(String(at))
      const ink = page.locator(`.tabletop-face__local-ink [data-brush="${brush}"]`)
      await expect(ink).toBeVisible()
      const distance = await ink.evaluate((node, [x, y]) => {
        const rig = node.closest('.tabletop-face')!.querySelector<SVGCircleElement>('[data-part="blade-tip"]')!
        const blade = new DOMPoint(rig.cx.baseVal.value, rig.cy.baseVal.value).matrixTransform(rig.getScreenCTM()!)
        const edge = new DOMPoint(x, y).matrixTransform((node as SVGGraphicsElement).getScreenCTM()!)
        return Math.hypot(blade.x - edge.x, blade.y - edge.y)
      }, [tipX, tipY])
      expect(distance, query + ' at ' + at + '%').toBeLessThan(2)
    }
  }
})

test('one slash leads the fading silhouettes to a single recipient', async ({ page }) => {
  for (const move of ['attack', 'counter']) {
    await page.goto('/?skill-preview=berserker_frenzy&move=' + move)
    const board = page.getByTestId('preview-board')
    const progress = page.getByRole('slider')
    const echoes = board.locator('.tabletop-fx__afterimage')
    await progress.fill('50')
    await expect(echoes).toHaveCount(0)
    await expect(board.locator('[data-duel-card="source"] img').first()).toHaveAttribute('src','/characters/art/berserker.webp')
    await expect(board.locator('[data-duel-card="target"] img')).toHaveAttribute('src','/characters/art/archer.webp')
    await progress.fill('77')
    await expect(board.locator('.tabletop-fx__slash-head')).toHaveCount(1)
    const picture = await board.evaluate(element => {
      function x(node: Element) { return (node as SVGGraphicsElement).getScreenCTM()!.e }
      const head = element.querySelector('.tabletop-fx__slash-head')!
      const destination = element.querySelector('[data-duel-card="target"]')!.getBoundingClientRect()
      return {
        head: x(head), ghosts: [...element.querySelectorAll('.tabletop-fx__afterimage')].map(x),
        recipient: destination.left + destination.width / 2,
      }
    })
    expect(picture.ghosts).toHaveLength(2)
    const advance = move === 'attack' ? 1 : -1
    const trailToTarget = [...picture.ghosts, picture.head, picture.recipient]
    for (let i = 1; i < trailToTarget.length; i++)
      expect((trailToTarget[i]! - trailToTarget[i - 1]!) * advance).toBeGreaterThan(0)
    await expect(board.locator('[data-anchor="seat"]')).toHaveCount(0)

    await progress.fill('91')
    await expect(board.locator('[data-anchor="duel-target"]')).toHaveCount(1)
    await expect(board.locator('.tabletop-fx__afterimages')).toBeVisible()
    await progress.fill('100')
    await expect(echoes).toHaveCount(0)
    await page.getByRole('checkbox', { name: '减弱动态' }).check()
    await progress.fill('77')
    await expect(board.locator('.tabletop-fx__slash-head, .tabletop-fx__afterimages')).toHaveCount(0)
    await expect(board.locator('[data-anchor="duel-target"]')).toHaveCount(1)
    await page.getByRole('checkbox', { name: '减弱动态' }).uncheck()
  }
})

test('developer gallery opens without a match and shares the selected skill', async ({ page }) => {
  const gameSockets: string[] = []
  page.on('websocket', socket => {
    // Vite also opens a development hot-reload socket.
    if (new URL(socket.url()).pathname === '/ws') gameSockets.push(socket.url())
  })
  await page.goto('/?skill-preview=plague_death_touch')
  await expect(page.getByRole('heading', { name: '死亡之触' })).toBeVisible()
  const preview = page.getByTestId('preview-board')
  const role = page.getByLabel('角色', { exact: true })
  await expect(role.locator('option')).toHaveCount(37)
  await page.getByRole('slider', { name: '演出进度' }).fill('65')
  await expect(preview.locator('.tabletop-fx__trail [data-insignia="death-palm"]')).toBeVisible()

  await page.getByRole('button', { name: '圣渎 常驻' }).click()
  await expect(page.getByTestId('continuous-skill')).toHaveText('持续生效')
  await expect(preview.getByTestId('tabletop-play-fx')).toHaveCount(0)
  await expect(page.getByRole('slider')).toHaveCount(0)

  await role.selectOption('sealer')
  await page.getByRole('button', { name: '水之封印 主动' }).click()
  await expect(page).toHaveURL(/skill-preview=water_seal$/)
  await page.reload()
  await expect(page.getByRole('heading', { name: '水之封印' })).toBeVisible()
  await page.getByRole('button', { name: '1.5×' }).click()
  await page.getByRole('checkbox', { name: '减弱动态' }).check()
  await page.getByRole('slider').fill('65')
  await expect(preview.locator('.tabletop-fx__stamp [data-insignia="seal-water"]')).toBeVisible()
  await expect(preview.locator('.tabletop-fx__trail')).toHaveCount(0)
  expect(gameSockets).toEqual([])
})

test('plague reaches each of the other five seats at its own printed card', async ({ page }) => {
  await page.goto('/?skill-preview=plague_outbreak')
  const board = page.getByTestId('preview-board')
  await page.getByRole('slider').fill('91')
  await expect(board.locator('[data-target-mode="group"]')).toBeVisible()
  await expect(board.locator('[data-duel-card]')).toHaveCount(0)
  await expect(board.locator('.landing')).toHaveCount(5)
  const landed = await board.evaluate(node => {
    const marks = [...node.querySelectorAll<SVGGraphicsElement>('[data-anchor="seat"]')].map(mark => mark.getScreenCTM()!)
    return [...node.querySelectorAll('.landing')].filter(seat => {
      const b = seat.getBoundingClientRect()
      return marks.some(pos => pos.e >= b.left && pos.e <= b.right && pos.f >= b.top && pos.f <= b.bottom)
    }).map(seat => seat.getAttribute('data-player-anchor'))
  })
  expect(landed).toEqual(['moon_goddess','onmyoji','prayer_master','priest','sage'])
})

test('the five persistent rules keep their owner and do not stage an invented duel', async ({ page }) => {
  for (const [skill, owner] of [
    ['crk_crimson_faith','crimson_knight'], ['plague_blasphemy','plague_mage'], ['ml_dark_bind','magic_lancer'],
    ['priest_guardian','priest'], ['bt_life_fire','butterfly_dancer'],
  ]) {
    await page.goto('/?skill-preview='+skill)
    const board = page.getByTestId('preview-board')
    await expect(board.getByTestId('continuous-skill')).toBeVisible()
    await expect(board.locator('[data-player-anchor] img')).toHaveAttribute('src','/characters/art/'+owner+'.webp')
    await expect(board.locator('[data-duel-card], [data-testid="tabletop-play-fx"]')).toHaveCount(0)
  }
})
