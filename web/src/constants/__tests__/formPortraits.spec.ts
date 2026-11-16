import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { characterArtSrc } from '../characterArt'
import { FORM_DISPLAY } from '../forms'

describe('form portraits', () => {
  it('ships distinct WebP artwork for every engine form', () => {
    const engine = readFileSync(resolve('../internal/model/forms.go'), 'utf8')
    const ids = [...engine.matchAll(/\bForm\w+\s*=\s*"(\w+)"/g)].map(match => match[1]!)
    expect(Object.keys(FORM_DISPLAY).sort()).toEqual(ids.sort())
    const hashes = new Set<string>()
    for (const id of ids) {
      const { role } = FORM_DISPLAY[id]!
      const url = characterArtSrc(role, id)
      expect(url).toBe(`/characters/forms/${id}.webp`)
      const asset = readFileSync(resolve('public', url.slice(1)))
      expect(asset.toString('ascii', 8, 12)).toBe('WEBP')
      expect(asset.equals(readFileSync(resolve('public', characterArtSrc(role).slice(1))))).toBe(false)
      hashes.add(createHash('sha256').update(asset).digest('hex'))
    }
    expect(hashes.size).toBe(ids.length)
  })

  it('retains the base art for a normal, unknown, or mismatched form', () => {
    for (const form of ['', 'unknown_form', 'heroic_form']) {
      expect(characterArtSrc('hero', form)).toBe('/characters/art/hero.webp')
    }
    expect(characterArtSrc(undefined, 'heroic_form')).toBe('')
  })
})
