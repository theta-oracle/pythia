import { describe, expect, it } from 'vitest'
import { PRIMARY, SOURCES, parseHash, routeToHash, sourceHash } from './nav'

describe('parseHash', () => {
  it('первичные адреса уровней', () => {
    expect(parseHash('#home').primary).toBe('home')
    expect(parseHash('#ask').primary).toBe('ask')
    expect(parseHash('#analytics').primary).toBe('analytics')
    expect(parseHash('#monitor').primary).toBe('monitor')
    expect(parseHash('').primary).toBe('home')
    expect(parseHash('#top').primary).toBe('home')
    expect(parseHash('#нет-такого').primary).toBe('home')
  })

  it('источник второго уровня с параметрами', () => {
    const route = parseHash('#source/hn?search=python&page=2')
    expect(route.primary).toBe('sources')
    expect(route.source).toBe('hn')
    expect(route.params.get('search')).toBe('python')
    expect(route.params.get('page')).toBe('2')
  })

  it('прежние адреса открывают те же экраны', () => {
    expect(parseHash('#stories')).toMatchObject({ primary: 'sources', source: 'hn' })
    expect(parseHash('#weather')).toMatchObject({ primary: 'sources', source: 'weather' })
    expect(parseHash('#wiki')).toMatchObject({ primary: 'sources', source: 'wiki' })
  })

  it('неизвестный источник замещается первым из реестра, параметры сбрасываются', () => {
    const route = parseHash('#source/нет-такого?search=python')
    expect(route.source).toBe(SOURCES[0]?.id)
    expect(route.params.toString()).toBe('')
  })

  it('лендинг и страницы доверия — отдельные маршруты вне вкладок', () => {
    expect(parseHash('#welcome')).toMatchObject({ primary: 'welcome', source: null })
    expect(parseHash('#about')).toMatchObject({ primary: 'about', topic: 'sources' })
    expect(parseHash('#about/honesty')).toMatchObject({ primary: 'about', topic: 'honesty' })
    expect(parseHash('#about/limits')).toMatchObject({ primary: 'about', topic: 'limits' })
    expect(parseHash('#about/неизвестно')).toMatchObject({ primary: 'about', topic: 'sources' })
    expect(parseHash('#api')).toMatchObject({ primary: 'api', source: null })
  })
})

describe('routeToHash', () => {
  it('адрес маршрута совпадает с разобранным', () => {
    const route = parseHash('#source/wiki?search=минск')
    expect(routeToHash(route)).toBe(`#source/wiki?search=${encodeURIComponent('минск')}`)
    expect(parseHash(routeToHash(route))).toMatchObject({ primary: 'sources', source: 'wiki' })
  })

  it('первичные уровни идут без параметров', () => {
    expect(routeToHash(parseHash('#ask'))).toBe('#ask')
    expect(routeToHash(parseHash('#analytics'))).toBe('#analytics')
    expect(routeToHash(parseHash('#monitor'))).toBe('#monitor')
    expect(routeToHash(parseHash('#welcome'))).toBe('#welcome')
    expect(routeToHash(parseHash('#about/honesty'))).toBe('#about/honesty')
    expect(routeToHash(parseHash('#api'))).toBe('#api')
    expect(routeToHash(parseHash('#stories'))).toBe('#source/hn')
  })

  it('выбор источника по умолчанию — первый из реестра', () => {
    const first = SOURCES[0]
    expect(first).toBeDefined()
    if (!first) {
      return
    }
    expect(routeToHash({ primary: 'sources', source: null, params: new URLSearchParams() })).toBe(
      sourceHash(first.id),
    )
  })
})

describe('реестры', () => {
  it('первичный уровень: обзор, спросить, аналитика, источники, мониторинг', () => {
    expect(PRIMARY.map((entry) => entry.id)).toEqual([
      'home',
      'ask',
      'analytics',
      'sources',
      'monitor',
    ])
  })

  it('у каждого источника есть адрес и ленивая загрузка', () => {
    for (const entry of SOURCES) {
      expect(parseHash(sourceHash(entry.id)).source).toBe(entry.id)
      expect(typeof entry.load).toBe('function')
    }
  })
})
