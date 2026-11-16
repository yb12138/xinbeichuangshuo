export type BerserkerVariant = 'attack' | 'counter' | 'frenzy' | 'tear' | 'roar' | 'blood-blade'

interface Pose { t: number; shoulder: number; blade: number; reach: number; chest: number; hip: number }
const slash: Pose[] = [
  { t:0, shoulder:0, blade:0, reach:1, chest:0, hip:0 },
  { t:.14, shoulder:-3, blade:-6, reach:1, chest:-1, hip:.5 },
  { t:.40, shoulder:9, blade:27, reach:.93, chest:-4, hip:1.8 },
  { t:.51, shoulder:12, blade:35, reach:.91, chest:-5, hip:2.4 },
  { t:.61, shoulder:-8, blade:102, reach:.96, chest:.5, hip:-.8 },
  { t:.68, shoulder:-19, blade:156, reach:.96, chest:4.5, hip:-3 },
  { t:.77, shoulder:-21, blade:158, reach:.93, chest:5, hip:-3.2 },
  { t:.87, shoulder:-12, blade:94, reach:.86, chest:2.8, hip:-1.7 },
  { t:.98, shoulder:0, blade:0, reach:1, chest:0, hip:0 },
]
const chamber: Pose[] = [
  { t:0, shoulder:0, blade:0, reach:1, chest:0, hip:0 },
  { t:.14, shoulder:-1, blade:-2, reach:.99, chest:-1, hip:.5 },
  { t:.40, shoulder:6, blade:17, reach:.94, chest:-5.8, hip:1.8 },
  { t:.51, shoulder:8, blade:21, reach:.92, chest:-7, hip:2 },
  { t:.68, shoulder:-2, blade:-13, reach:.97, chest:3.8, hip:-1.8 },
  { t:.77, shoulder:-3, blade:-16, reach:.98, chest:4.4, hip:-2.3 },
  { t:.98, shoulder:0, blade:0, reach:1, chest:0, hip:0 },
]

export function berserkerPoseAt(variant: BerserkerVariant, progress: number): Pose {
  const keys = variant === 'roar' || variant === 'frenzy' ? chamber : slash
  const t = Math.max(0, Math.min(1, progress))
  const index = keys.findIndex(k => k.t > t)
  if (index < 1) return keys[keys.length-1]!
  const a = keys[index-1]!, b = keys[index]!
  const u = (t-a.t)/(b.t-a.t)
  // A monotone tangent keeps the short strike continuous through its contact key.
  function channel(key: Exclude<keyof Pose, 't'>) {
    function tangent(i: number) {
      if (!i || i===keys.length-1) return 0
      const p=keys[i-1]!, q=keys[i]!, r=keys[i+1]!
      const before=(q[key]-p[key])/(q.t-p.t), after=(r[key]-q[key])/(r.t-q.t)
      return before*after<=0 ? 0 : 2*before*after/(before+after)
    }
    return a[key]*(1-u)**2*(1+2*u)+b[key]*u*u*(3-2*u)
      +(b.t-a.t)*(tangent(index-1)*u*(1-u)**2-tangent(index)*u*u*(1-u))
  }
  const weight = variant==='counter' ? .84 : 1
  return { t, shoulder:weight*channel('shoulder'), blade:weight*channel('blade'), reach:channel('reach'),
    chest:channel('chest')*(variant==='roar' ? 1.32 : 1), hip:weight*channel('hip') }
}

// Registered in the new 492 × 480 painting. Artwork and trail share the same
// affine transform, including the sword's rotation around the painted fist.
export const berserkerFrame = { x:-39, y:13, scale:.72 }
export const berserkerJoints = { waist:[257,285], shoulder:[299,175], grip:[165,238], tip:[19,116] } as const
type Point = readonly [number,number]
export function berserkerTransforms(p: Pose) {
  const {waist,shoulder,grip} = berserkerJoints
  const angle = p.shoulder
  const pitch = 1 + p.chest*.003
  return {
    hip: `rotate(${p.hip} ${waist.join(' ')})`,
    torso: `rotate(${p.chest} ${waist.join(' ')})`,
    arms: `rotate(${angle} ${shoulder.join(' ')})`,
    forearm: `translate(${shoulder.join(' ')}) scale(1 ${pitch}) translate(${-shoulder[0]} ${-shoulder[1]})`,
    blade: `translate(${grip.join(' ')}) rotate(${p.blade-angle}) scale(${p.reach}) translate(${-grip[0]} ${-grip[1]})`,
  }
}
export function bladeTipAt(variant: BerserkerVariant, progress: number) {
  const pose = berserkerPoseAt(variant,progress)
  const {waist,shoulder,grip,tip} = berserkerJoints
  let x = grip[0]+(tip[0]-grip[0])*pose.reach
  let y = grip[1]+(tip[1]-grip[1])*pose.reach
  function rotate(pivot: Point, degrees: number) {
    const a=degrees*Math.PI/180, dx=x-pivot[0], dy=y-pivot[1]
    x=pivot[0]+dx*Math.cos(a)-dy*Math.sin(a)
    y=pivot[1]+dx*Math.sin(a)+dy*Math.cos(a)
  }
  rotate(grip,pose.blade-pose.shoulder)
  y=shoulder[1]+(y-shoulder[1])*(1+pose.chest*.003)
  rotate(shoulder,pose.shoulder)
  rotate(waist,pose.chest)
  rotate(waist,pose.hip)
  return { x:berserkerFrame.x+x*berserkerFrame.scale, y:berserkerFrame.y+y*berserkerFrame.scale }
}
