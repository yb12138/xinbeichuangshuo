export interface SoundOptions { pan?: number; gain?: number; rate?: number; delay?: number }

/** 导演只认得音效名，不关心怎么发声；测试与静音时用 SILENT。 */
export interface Sound {
  play(cue: string, options?: SoundOptions): void
  /** 对峙时的低鸣。 */
  tension(on: boolean): void
  /** 音乐短暂压低，给关键一下让路。 */
  duck(amountDb: number, seconds: number): void
}

export const SILENT: Sound = { play: () => {}, tension: () => {}, duck: () => {} }
