import { clamp01, linear, type Ease } from './ease'

interface Track {
  start: number
  duration: number
  fn: (t: number) => void
  ease: Ease
  done: () => void
}

/**
 * 舞台唯一的时钟。所有动作都是挂在它上面的轨道，因此倍速、顿帧、快进和逐帧录制
 * 只需要改这一处。动作写成 async 函数，用 await clock.tween(...) 逐拍推进。
 */
export class StageClock {
  /** 受倍速与顿帧影响的舞台时间（秒）。 */
  time = 0
  /** 不受顿帧影响，镜头震动等用它。 */
  realTime = 0
  speed = 1
  /** 单帧最多推进多少秒；切回页面时避免一步跳过整段演出。 */
  maxStep = 0.25
  private frozen = 0
  private skipping = 0
  private tracks: Track[] = []

  update(realDt: number) {
    const dt = Math.max(0, Math.min(realDt, this.maxStep))
    this.realTime += dt
    let scaled = dt * this.speed
    if (this.frozen > 0) {
      const held = Math.min(this.frozen, scaled)
      this.frozen -= held
      scaled -= held
    }
    this.time += scaled
    this.runTracks()
  }

  private runTracks() {
    if (!this.tracks.length) return
    const live = this.tracks
    this.tracks = []
    const finished: Track[] = []
    for (const track of live) {
      const t = track.duration <= 0 ? 1 : clamp01((this.time - track.start) / track.duration)
      track.fn(track.ease(t))
      if (t >= 1) finished.push(track)
      else this.tracks.push(track)
    }
    for (const track of finished) track.done()
  }

  tween(seconds: number, fn: (t: number) => void, ease: Ease = linear): Promise<void> {
    if (this.skipping > 0 || seconds <= 0) {
      fn(ease(1))
      return Promise.resolve()
    }
    fn(ease(0))
    return new Promise(done => this.tracks.push({ start: this.time, duration: seconds, fn, ease, done }))
  }

  wait(seconds: number): Promise<void> {
    return this.tween(seconds, () => {})
  }

  /** 顿帧：整个舞台停住片刻，让命中有分量。 */
  hitStop(seconds: number) {
    if (this.skipping > 0) return
    this.frozen = Math.max(this.frozen, seconds)
  }

  get isSkipping() {
    return this.skipping > 0
  }

  /**
   * 跳过：现有轨道立刻到终点，期间新开的轨道也立刻完成，直到 release。
   * 调用方在正在进行的动作真正结束后 release，保证画面停在最终状态。
   */
  beginSkip() {
    this.skipping += 1
    this.frozen = 0
    const live = this.tracks
    this.tracks = []
    for (const track of live) track.fn(track.ease(1))
    for (const track of live) track.done()
  }

  endSkip() {
    this.skipping = Math.max(0, this.skipping - 1)
  }

  /** 离开对局时丢弃全部轨道；被丢弃的 Promise 仍会完成，避免悬挂。 */
  clear() {
    const live = this.tracks
    this.tracks = []
    this.frozen = 0
    for (const track of live) track.done()
  }

  get activeTracks() {
    return this.tracks.length
  }
}
