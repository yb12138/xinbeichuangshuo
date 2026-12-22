import * as THREE from 'three'
import { Performer } from '../director/performer'
import { SanctumStage } from '../stage'
import type { Side } from '../scene/layout'

/** 开发用：把舞台摆成一个固定局面，由外部逐帧推进并截图。 */
export async function mountProto(root: HTMLElement) {
  const params = new URLSearchParams(location.search)
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;display:block'
  root.replaceChildren(canvas)
  const stage = new SanctumStage(canvas, { manual: true, tier: (params.get('tier') as 'high') ?? 'high' })
  stage.resize(innerWidth, innerHeight)
  await stage.load()
  const teams: [Side, string[]][] = [
    ['left', (params.get('left') ?? 'berserker,saintess,blade_master').split(',')],
    ['right', (params.get('right') ?? 'sealer,magical_girl,assassin').split(',')],
  ]
  let n = 0
  for (const [side, roles] of teams) for (const [slot, role] of roles.entries()) {
    const hero = stage.addHero(`p${++n}`, side, slot)
    await hero.load(role)
    hero.regalia.halo.sync(3 + (n % 4), 6)
    hero.regalia.syncFeathers(n % 3)
  }
  stage.candles.sync('left', Number(params.get('ml') ?? 15))
  stage.candles.sync('right', Number(params.get('mr') ?? 15))
  stage.windows.sync('left', Number(params.get('cl') ?? 3), ['saintess', 'berserker', 'blade_master', 'saintess', 'berserker'])
  stage.windows.sync('right', Number(params.get('cr') ?? 2), ['magical_girl', 'assassin', 'sealer', 'assassin', 'sealer'])
  stage.stones.sync('left', 2, 1)
  stage.stones.sync('right', 1, 2)
  await new Promise(r => setTimeout(r, 400))
  for (let i = 0; i < 4; i++) stage.frame(0.1)
  Object.assign(window, { __stage: stage, __perf: new Performer(stage), __V: (x: number, y: number, z: number) => new THREE.Vector3(x, y, z) })
  document.body.dataset.ready = '1'
}
