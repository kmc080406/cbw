'use strict'

const $ = id => document.getElementById(id)
const teams = new Set(['GEN', 'BLG', 'DK', 'IG', 'T1', 'HLE', 'LYON'])
const announcement = 'https://discord.com/channels/1583101646051741768/1583103604166758610'
const statusText = new Map([
  ['success', ['디스코드 참여 완료', '대회 서버에서 공지사항과 경기 일정을 확인해 주세요.']],
  ['error', ['연결하지 못했어요', '잠시 후 다시 시도해 주세요. 문제가 계속되면 대회 운영진에게 문의해 주세요.']],
  ['expired', ['인증 시간이 지났어요', '이름을 다시 조회한 뒤 디스코드에 참여해 주세요.']],
  ['mismatch', ['계정을 확인해 주세요', '신청할 때 등록한 디스코드 계정으로 로그인해 주세요. 계정이 바뀌었다면 운영진에게 문의해 주세요.']],
  ['pending', ['참여 확인이 필요해요', '디스코드에서 서버 가입 절차를 마친 뒤 다시 시도해 주세요. 역할이 보이지 않으면 운영진에게 문의해 주세요.']],
  ['unavailable', ['디스코드 연결 준비 중', '운영진이 연결을 준비하고 있어요. 잠시 후 다시 시도해 주세요.']]
])
let participant = ''
let lookupToken = 0

function show(view) {
  for (const id of ['lookup', 'assignment', 'squad', 'join', 'outcome']) $(id).hidden = id !== view
  $(view).querySelector('h1').focus({preventScroll: true})
  window.scrollTo(0, 0)
}

function showStatus(key) {
  const [title, detail] = statusText.get(key) || statusText.get('error')
  $('outcome-title').textContent = title
  $('outcome-detail').textContent = detail
  $('next').querySelector('span').textContent = key === 'success' ? '공지사항 열기' : '다시 조회하기'
  $('next').href = key === 'success' ? announcement : '/'
  show('outcome')
}

function busy(form, value) {
  const button = form.querySelector('button[type=submit]')
  if (value) button.dataset.label = button.querySelector('span').textContent
  button.querySelector('span').textContent = value ? '확인 중…' : button.dataset.label
  button.disabled = value
  button.setAttribute('aria-busy', String(value))
  form.querySelector('input').readOnly = value
}

async function post(url, body) {
  const timer = new AbortController()
  const timeout = setTimeout(() => timer.abort(), 15000)
  try {
    const response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      body: JSON.stringify(body), signal: timer.signal
    })
    const data = await response.json()
    if (!response.ok || data.error) {
      return { error: typeof data.error === 'string' ? data.error : '잠시 후 다시 시도해 주세요.' }
    }
    return data
  } catch {
    return {error: '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'}
  } finally {
    clearTimeout(timeout)
  }
}

function render(data) {
  const hasTeam = teams.has(data.team)
  const roster = hasTeam && Array.isArray(data.members) ? data.members : []
  $('crest').src = hasTeam ? '/teams/' + data.team + '.png' : '/cbw.png'
  $('assignment-title').textContent = hasTeam ? data.team : data.role
  $('nickname').textContent = hasTeam ? [data.position || data.role, data.nickname].filter(Boolean).join(' · ') : 'CBW 2026'
  $('open-squad').hidden = !roster.length
  $('squad-title').textContent = hasTeam ? data.team + ' 팀원' : '팀원'
  $('members').replaceChildren()
  for (const member of roster) {
    const li = document.createElement('li')
    const lane = document.createElement('span')
    const nickname = document.createElement('strong')
    lane.textContent = member.position
    nickname.textContent = member.nickname
    li.append(lane)
    if (data.role === '선수' && member.nickname === data.nickname) {
      li.className = 'current'
      const mark = document.createElement('small')
      mark.textContent = '나'
      li.append(mark)
    }
    li.append(nickname)
    $('members').append(li)
  }
  const needsCode = data.discordReady && data.needsCode
  $('code-wrap').hidden = !needsCode
  $('code').required = !!needsCode
  $('code').disabled = !needsCode
  $('join-form').querySelector('button').disabled = !data.discordReady
  $('join-form').hidden = !data.discordReady
  const auth = needsCode ? '개인 참가 코드를 입력하고 디스코드 계정을 연결해 주세요.' : '신청서에 등록한 디스코드 계정으로 참여해 주세요.'
  $('join-help').textContent = data.discordReady
    ? auth + (data.nickname ? ' 서버에서는 ' + data.nickname + ' 닉네임을 사용해요.' : '')
    : '운영진이 디스코드 연결을 준비하고 있어요.'
  show('assignment')
}

function reset() {
  lookupToken++
  participant = ''
  $('name').value = $('code').value = ''
  $('lookup-error').textContent = $('join-error').textContent = ''
  $('members').replaceChildren()
  $('squad-title').textContent = '팀원'
  $('assignment-title').textContent = $('nickname').textContent = $('join-help').textContent = ''
  $('crest').removeAttribute('src')
  for (const form of document.forms) {
    if (form.querySelector('[aria-busy=true]')) busy(form, false)
    form.querySelector('input').removeAttribute('aria-invalid')
  }
  $('join-form').querySelector('button').disabled = true
}

$('open-squad').addEventListener('click', () => show('squad'))
$('open-join').addEventListener('click', () => show('join'))
$('squad-back').addEventListener('click', () => show('assignment'))
$('join-back').addEventListener('click', () => {
  if ($('join-form').querySelector('[aria-busy=true]')) return
  $('code').value = ''
  $('join-error').textContent = ''
  show('assignment')
})

$('reset').addEventListener('click', () => {
  reset()
  show('lookup')
  $('name').focus({preventScroll:true})
})
window.addEventListener('pagehide', reset)
window.addEventListener('pageshow', event => {
  if (event.persisted) show('lookup')
})

$('lookup-form').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const name = $('name').value.trim()
  if (!name) {
    $('lookup-error').textContent = '이름을 입력해 주세요.'
    $('name').focus()
    return
  }
  const token = ++lookupToken
  $('lookup-error').textContent = ''
  $('name').removeAttribute('aria-invalid')
  busy(form, true)
  const result = await post('/api/lookup', {name})
  if (token !== lookupToken) return
  busy(form, false)
  if (result.error || !result.role) {
    $('lookup-error').textContent = result.error || '배정 정보를 확인할 수 없어요. 운영진에게 문의해 주세요.'
    $('name').setAttribute('aria-invalid','true')
    $('name').focus()
    return
  }
  participant = name
  $('name').value = ''
  render(result)
})

$('join-form').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  if (!participant || form.querySelector('button').disabled) return
  const token = lookupToken
  $('join-error').textContent = ''
  busy(form, true)
  const data = await post('/api/discord/start', {name: participant, code: $('code').value.trim()})
  if (token !== lookupToken) return
  $('code').value = ''
  try {
    const url = new URL(data.url)
    if (url.origin === 'https://discord.com' && !url.username && !url.password &&
        ['/oauth2/authorize','/oauth2/authorize/'].includes(url.pathname)) {
      window.location.assign(url.href)
      return
    }
  } catch {
    // A failed start returns an error message without an authorization URL.
  }
  busy(form, false)
  $('join-error').textContent = data.error || '디스코드 연결 주소를 확인할 수 없어요. 다시 시도해 주세요.'
})

const joinStatus = new URLSearchParams(location.search).get('join')
if (joinStatus !== null) {
  history.replaceState(null, '', '/')
  showStatus(joinStatus)
}
