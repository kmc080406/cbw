// Only these view names and a fresh, unrelated visit ID can reach history.
export function createNavigation(onChange, win = window) {
  const { history, location } = win
  const path = location.pathname
  let view = 'lookup'
  let visit = null
  let pending = false
  let tracking = true

  function change(next) {
    view = next
    onChange(next)
  }

  function write(method, next) {
    try {
      history[method]({ cbw: next, visit }, '', path)
    } catch {
      // A browser can throttle history mutations. Keep the in-page buttons usable.
      tracking = false
    }
  }

  function open(next) {
    if (pending) return false
    if (view === 'lookup' && next === 'assignment') {
      visit = crypto.getRandomValues(new Uint32Array(4)).join('.')
    } else if (view !== 'assignment' || next !== 'squad') {
      return false
    }
    if (tracking) write('pushState', next)
    change(next)
    return true
  }

  function travel(steps) {
    if (!tracking || pending) return false
    pending = true
    try {
      history.go(-steps)
      return true
    } catch {
      pending = false
      tracking = false
      return false
    }
  }

  function back() {
    if (pending || view !== 'squad') return false
    if (!travel(1)) change('assignment')
    return true
  }

  function reset() {
    // Clear the UI and revoke *all* forward entries before asynchronous traversal.
    const depth = view === 'squad' ? 2 : view === 'assignment' ? 1 : 0
    visit = null
    change('lookup')
    if (!depth || !travel(depth)) write('replaceState', 'lookup')
  }

  win.addEventListener('popstate', ({ state }) => {
    pending = false
    if (tracking && visit && state?.visit === visit && !location.hash && !location.search &&
        (state.cbw === 'assignment' || state.cbw === 'squad')) {
      if (view !== state.cbw) change(state.cbw)
      return
    }
    visit = null
    write('replaceState', 'lookup')
    if (view !== 'lookup') change('lookup')
  })

  win.addEventListener('pagehide', () => {
    pending = false
    visit = null
    change('lookup')
  })
  win.addEventListener('pageshow', event => {
    if (!event.persisted) return
    pending = false
    visit = null
    write('replaceState', 'lookup')
    change('lookup')
  })

  // Discard URL parameters and any state left by an earlier visit.
  write('replaceState', 'lookup')
  return { open, back, reset, get view() { return view } }
}
