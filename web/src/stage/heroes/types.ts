/** 七种身法。每种只编排一次，角色之间靠武器轨迹、镜头和招牌技拉开差别。 */
export type Body = 'cleave' | 'swift' | 'thrust' | 'shoot' | 'close' | 'chant' | 'dance'

export interface HeroStage {
  id: string
  body: Body
  trail: {
    /** 刀路外缘：plain 随元素，sawtooth 带锯齿，twin 双刃，petal 花瓣，thread 细线 */
    shape: 'plain' | 'sawtooth' | 'twin' | 'petal' | 'thread'
    width: number
    /** 没有元素的招式用这组颜色：[亮芯, 主色, 暗边] */
    colors?: [string, string, string]
  }
  /** 招牌技：技能 id 与镜头脚本名（director/signatures 里登记）。 */
  signature: { skill: string; shot: string }
}
