import test from 'node:test'
import assert from 'node:assert/strict'
import { createNavigation } from '../public/navigation.js'

// Queue history.go like a browser, so a second tap can race the popstate event.
function browser(url = '/') {
  const location = new URL(url, 'https://example.test')
  const entries = [{ state: null, url: location.href }]
  const queue = []
  let index = 0
  let listeners = new Map()
  function emit(type, data) { listeners.get(type)?.(data) }
  const history = {
    replaceState(state, _, path) {
      location.href = new URL(path, location).href
      entries[index] = { state: structuredClone(state), url: location.href }
    },
    pushState(state, title, path) {
      entries.length = ++index
      this.replaceState(state, title, path)
    },
    go(delta) { queue.push(delta) }
  }
  function flush() {
    while (queue.length) {
      const target = index + queue.shift()
      if (!entries[target]) continue
      index = target
      location.href = entries[index].url
      emit('popstate', { state: structuredClone(entries[index].state) })
    }
  }
  function load() {
    listeners = new Map()
    const changes = []
    const nav = createNavigation(view => changes.push(view), {
      location, history, addEventListener: (type, listener) => listeners.set(type, listener)
    })
    return { nav, changes }
  }
  return { ...load(), load, history, location, entries, emit, queue, flush }
}

test('only view names and independent visit IDs are recorded, no legacy link or submit data', () => {
  const { nav, changes, entries, location } = browser('/?join=expired#' + 'a'.repeat(48))
  assert.equal(location.href, 'https://example.test/')
  assert.deepEqual(changes, [])
  assert.equal(nav.view, 'lookup')
  const participant = { name: '가상참가자', nickname: 'Example', members: [] }
  assert.equal(nav.open(participant), false)
  assert.equal(nav.open('join'), false)
  assert.equal(nav.open('assignment', participant), true)
  assert.equal(nav.open('join'), false)
  assert.equal(nav.open('outcome'), false)
  assert.equal(nav.open('squad', participant), true)
  for (const { state, url } of entries) {
    assert.equal(url, 'https://example.test/')
    assert.deepEqual(Object.keys(state).sort(), ['cbw', 'visit'])
    if (state.visit) assert.match(state.visit, /^\d+(?:\.\d+){3}$/)
  }
  assert.deepEqual(entries.map(e => e.state.cbw), ['lookup', 'assignment', 'squad'])
})

test('back and forward work within one visit, duplicate taps cannot jump past assignment', () => {
  const { nav, changes, entries, history, flush, queue } = browser()
  nav.open('assignment')
  assert.equal(nav.open('assignment'), false)
  nav.open('squad')
  assert.equal(nav.open('squad'), false)
  assert.equal(nav.open('join'), false)
  assert.equal(entries.length, 3)
  assert.equal(nav.back(), true)
  assert.equal(nav.back(), false)
  assert.deepEqual(queue, [-1])
  flush()
  assert.equal(nav.back(), false)
  history.go(1)
  flush()
  history.go(-1)
  flush()
  assert.deepEqual(changes, ['assignment', 'squad', 'assignment', 'squad', 'assignment'])
  history.go(-1)
  flush()
  history.go(1)
  flush()
  history.go(1)
  flush()
  assert.equal(nav.view, 'lookup')
  assert.deepEqual(changes.slice(5), ['lookup'])
})

test('leaving the assignment page for Discord clears the profile with no intermediate history', () => {
  const { nav, changes, entries, emit } = browser()
  nav.open('assignment')
  emit('pagehide', { persisted: true })
  assert.equal(nav.view, 'lookup')
  emit('pageshow', { persisted: true })
  assert.deepEqual(changes, ['assignment', 'lookup', 'lookup'])
  assert.deepEqual(entries.map(entry => entry.state.cbw), ['lookup', 'lookup'])
  assert.ok(entries.every(entry => entry.url === 'https://example.test/'))
})

test('reset clears immediately, forward and old visits cannot revive participant screens', () => {
  const { nav, changes, entries, history, emit, flush } = browser()
  nav.open('assignment')
  nav.open('squad')
  const old = entries[2].state
  nav.reset()
  assert.equal(nav.view, 'lookup')
  assert.equal(nav.open('squad'), false)
  flush()
  history.go(2)
  flush()
  assert.deepEqual(changes, ['assignment', 'squad', 'lookup'])
  nav.open('assignment')
  emit('popstate', { state: old })
  assert.equal(nav.view, 'lookup')
  nav.open('assignment')
  nav.open('squad')
  nav.back()
  nav.reset()
  flush()
  assert.equal(nav.view, 'lookup')
})

test('reload and back-forward cache restoration always invalidate old views', () => {
  const { nav, history, load, flush, emit } = browser()
  nav.open('assignment')
  nav.open('squad')
  history.go(-1)
  flush()
  const fresh = load()
  history.go(1)
  flush()
  assert.equal(fresh.nav.view, 'lookup')
  fresh.nav.open('assignment')
  fresh.nav.open('squad')
  emit('pagehide', { persisted: true })
  assert.equal(fresh.nav.view, 'lookup')
  emit('pageshow', { persisted: true })
  history.go(-1)
  flush()
  assert.equal(fresh.nav.view, 'lookup')
  assert.deepEqual(fresh.changes, ['assignment', 'squad', 'lookup', 'lookup'])
})

test('in-page controls still work if the browser refuses to write history', () => {
  const { nav, history } = browser()
  history.pushState = () => { throw new Error('throttled') }
  nav.open('assignment')
  nav.open('squad')
  nav.back()
  assert.equal(nav.view, 'assignment')
  nav.reset()
  assert.equal(nav.view, 'lookup')
})
