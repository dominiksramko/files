import { describe, expect, it } from 'vitest'
import { indentUnitOf, languageOf } from '@/utils/codeLanguage'

describe('languageOf', () => {
  it.each([
    ['main.go', 'Go'], ['App.vue', 'Vue'], ['data.JSON', 'JSON'], ['deploy.sh', 'Shell'], ['Dockerfile', 'Dockerfile'],
    ['server.conf', 'Properties files'], ['app.cfg', 'Properties files'], ['.env', 'Properties files'], ['nginx.conf', 'Nginx'],
    ['script.ps1', 'PowerShell'], ['Cargo.toml', 'TOML'],
  ])('tells that %s is %s', (name, language) => {
    expect(languageOf(name)?.name).toBe(language)
  })

  it.each(['notes.txt', 'server.log', 'server.log.1', 'realmlist.wtf', 'README'])('takes %s for plain text', (name) => {
    expect(languageOf(name)).toBeNull()
  })
})

describe('indentUnitOf', () => {
  it('finds what a text is indented with', () => {
    expect(indentUnitOf('a:\n  b: 1\n    c: 2\n')).toBe('  ')
    expect(indentUnitOf('def a():\n    return 1\n')).toBe('    ')
    expect(indentUnitOf('func a() {\n\treturn\n}\n')).toBe('\t')
    expect(indentUnitOf('not at all\n')).toBe('  ')
  })
})
