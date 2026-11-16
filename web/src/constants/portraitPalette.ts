// Colors picked from each existing character illustration (fabric, painted shadows and highlights).
// They identify the caster; game elements and hidden card properties are never derived from them.
export interface PortraitPalette { accent: string; shadow: string; light: string }

const tones = (accent: string, shadow: string, light: string): PortraitPalette => ({ accent, shadow, light })
const palettes: Record<string, PortraitPalette> = {
  adventurer: tones('#c195c4', '#372743', '#fae0d4'),
  angel: tones('#e7b967', '#6a4c42', '#f9f2ce'),
  arbiter: tones('#e790ad', '#5f2635', '#f9e6ea'),
  archer: tones('#d9b763', '#354236', '#f3ecd1'),
  assassin: tones('#91cdab', '#1d3443', '#dff7ed'),
  bard: tones('#bfadd3', '#2c2e4d', '#f0e2ee'),
  beast_samurai: tones('#b4aad8', '#292b48', '#e3e5f5'),
  berserker: tones('#cc7076', '#33233d', '#e9c5e1'),
  blade_master: tones('#b3ce98', '#2f354c', '#ecf3e3'),
  blaze_witch: tones('#64bcd1', '#3f2d48', '#efe1ef'),
  blood_priestess: tones('#e49c8e', '#462741', '#f6eddb'),
  butterfly_dancer: tones('#edb96f', '#654028', '#fceebc'),
  crimson_knight: tones('#ec817e', '#47233d', '#fcd5cb'),
  crimson_sword_spirit: tones('#dd8696', '#39253c', '#f1dad9'),
  elementalist: tones('#e2be5b', '#4c3b31', '#f5eacc'),
  elf_archer: tones('#8bc8c6', '#2d556a', '#e4f6d9'),
  fighter: tones('#b1cb7e', '#314c35', '#f0efd4'),
  hero: tones('#efab62', '#342e39', '#f6e8cb'),
  holy_bow: tones('#9dbede', '#30334b', '#e9eaff'),
  holy_lancer: tones('#8dc7dc', '#2b4064', '#e5f2ff'),
  magic_bow: tones('#c398cd', '#3a243c', '#ebcfed'),
  magic_lancer: tones('#a7a4d2', '#352b4c', '#e9dbf9'),
  magic_swordsman: tones('#91bbdd', '#2b344f', '#e9e8ed'),
  magical_girl: tones('#edb778', '#653845', '#f8ebc9'),
  moon_goddess: tones('#c3b3db', '#372f54', '#f3dfed'),
  onmyoji: tones('#dba3ca', '#322f4d', '#f7e4df'),
  plague_mage: tones('#b58fc3', '#372340', '#ebdce8'),
  prayer_master: tones('#c5aedb', '#4d3f6c', '#f9eccc'),
  priest: tones('#87c7d8', '#264268', '#e0f1f6'),
  sage: tones('#debe69', '#462f3e', '#f1eac1'),
  saintess: tones('#b6cae5', '#303453', '#e7eff6'),
  sealer: tones('#df9099', '#41243e', '#f3e2de'),
  soul_sorcerer: tones('#c8a6cf', '#44304b', '#f4e8f0'),
  spirit_caster: tones('#ebc56b', '#583a3d', '#f7eed1'),
  sword_emperor: tones('#aec2d2', '#2e3149', '#ecf0f3'),
  valkyrie: tones('#a6b6dc', '#353456', '#edecff'),
  war_homunculus: tones('#ddd99f', '#36446d', '#eeede2'),
}

const fallback = tones('#abc0d5', '#30384c', '#edf3fa')

export function portraitPalette(roleId?: string | null): PortraitPalette {
  return roleId && Object.prototype.hasOwnProperty.call(palettes, roleId) ? palettes[roleId]! : fallback
}
