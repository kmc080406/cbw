import { createNavigation } from './navigation.js'

import { clubs, positions, makePass } from './pass.js?v=names1'

const $ = id => document.getElementById(id)
const teams = new Map([...clubs].map(([code, [name]]) => [code,name]))
const announcement = $('notice').href
const channelByRole = new Map([
  ['GEN','1583102670095388813'], ['BLG','1583102893358055616'],
  ['DK','1583102974060666951'], ['IG','1583103001252597911'],
  ['T1','1583103028574032037'], ['HLE','1583103088120700968'],
  ['LYON','1583103116922978407'], ['해설','1583103194014285855']
])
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
let passInfo = null
let passUrl = ''
let previewRequest = 0

function clearPass() {
  previewRequest++
  if (passUrl) URL.revokeObjectURL(passUrl)
  passUrl = ''
  $('card').hidden = $('download').hidden = true
  $('card').removeAttribute('src')
  $('download').removeAttribute('href')
  $('pass-status').textContent = ''
}

async function previewPass() {
  if (!passInfo || $('pass').open) return
  const info = passInfo
  clearPass()
  const request = previewRequest
  $('pass-status').textContent = '카드를 만들고 있어요…'
  $('pass').showModal()
  try {
    const result = await post('/api/lookup', {name:participant, includeCard:true})
    if (request !== previewRequest || !$('pass').open) return
    if (!result.realName || result.error) {
      $('pass-status').textContent = result.error || '이름을 다시 조회해 주세요.'
      return
    }
    const file = await makePass({...info, realName:result.realName})
    if (request !== previewRequest || !$('pass').open) return
    const src = await new Promise((resolve,reject) => {
      const reader = new FileReader()
      reader.onerror = reject
      reader.onload = () => resolve(reader.result)
      reader.readAsDataURL(file)
    })
    if (request !== previewRequest || !$('pass').open) return
    $('card').src = src
    await $('card').decode()
    if (request !== previewRequest || !$('pass').open) return
    passUrl = URL.createObjectURL(file)
    $('download').href = passUrl
    $('download').download = 'CBW-2026-' + (info.team || 'CAST') + '.png'
    $('card').hidden = $('download').hidden = false
    $('pass-status').textContent = '실명이 포함된 카드예요. 공유할 때 주의해 주세요.'
  } catch {
    if (request === previewRequest) $('pass-status').textContent = '카드를 만들지 못했어요. 창을 닫고 다시 시도해 주세요.'
  }
}

$('guide-open').addEventListener('click', () => $('guide').showModal())
$('pass-open').addEventListener('click', previewPass)
$('pass').addEventListener('close', () => { if (!$('pass').open) clearPass() })
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return
    const r = dialog.getBoundingClientRect()
    if (event.clientX < r.left || event.clientX > r.right ||
        event.clientY < r.top || event.clientY > r.bottom) dialog.close()
  })
}

function roleIcon(label) {
  const d = positions.get(label)?.[1]
  if (!d) return null
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','0 0 32 32')
  svg.setAttribute('aria-hidden','true')
  const path = document.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',d)
  svg.append(path)
  return svg
}

function show(view) {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
  for (const id of ['lookup', 'assignment', 'squad', 'join', 'outcome']) $(id).hidden = id !== view
  if (view !== 'squad') {
    $('members').replaceChildren()
    $('squad-error').textContent = ''
    $('member-labels').hidden = true
  }
  document.body.dataset.view = view
  if (view === 'join') $('code').removeAttribute('aria-invalid')
  $(view).querySelector('h1').focus({preventScroll: true})
  window.scrollTo(0, 0)
}

function showStatus(key) {
  const [title, detail] = statusText.get(key) || statusText.get('error')
  $('outcome-icon').hidden = key !== 'success'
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
  const color = clubs.get(data.team)?.[1] || '#b9d9ff'
  passInfo = { team: hasTeam ? data.team : null, fullName: teams.get(data.team),
    nickname: data.nickname, role: data.role, position: data.position, color }
  document.body.dataset.club = hasTeam ? data.team : 'CAST'
  document.body.style.setProperty('--club', color)
  $('lineup-title').textContent = hasTeam ? 'Team assignment' : 'Broadcast team'
  $('join-profile').textContent = [data.team, data.position || data.role, data.nickname].filter(Boolean).join('   /   ')
  $('crest').src = hasTeam ? '/teams/' + data.team + '.png' : '/cbw.png'
  $('assignment-title').textContent = hasTeam ? data.team : data.role
  $('team-full').textContent = hasTeam ? teams.get(data.team) : '청북고 e스포츠 대회'
  $('team-full').hidden = hasTeam && data.team === teams.get(data.team)
  $('profile').hidden = !hasTeam
  $('role-label').textContent = data.role === '선수' ? '포지션' : '역할'
  $('position').textContent = data.position || data.role
  const icon = roleIcon(data.position)
  if (icon) $('position').prepend(icon)
  $('nickname').textContent = data.nickname || '—'
  $('player-name').textContent = participant
  $('player-name').classList.toggle('long', participant.length > 5)
  $('open-squad').hidden = !hasTeam
  $('squad-title').textContent = hasTeam ? data.team + ' 팀원' : '팀원'
  $('squad-crest').src = $('crest').src
  $('emblem').src = $('crest').src
  $('watermark').textContent = hasTeam ? data.team : ''
  $('trophy').hidden = hasTeam
  $('emblem').parentElement.hidden = !hasTeam
  const channel = channelByRole.get(data.team || data.role)
  const jump = $('team-link')
  jump.hidden = !channel
  if (channel) {
    jump.href = 'https://discord.com/channels/1583101646051741768/' + channel
    jump.textContent = hasTeam ? '이미 참여했다면 ' + data.team + ' 팀 채팅 열기 ↗' : '이미 참여했다면 해설실 열기 ↗'
  }
  for (const logo of document.querySelectorAll('footer img')) {
    logo.classList.toggle('chosen', logo.alt === data.team)
  }
  const needsCode = data.discordReady && data.needsCode
  $('code-wrap').hidden = !needsCode
  $('code').required = !!needsCode
  $('code').disabled = !needsCode
  $('join-form').querySelector('button').disabled = !data.discordReady
  $('join-form').hidden = !data.discordReady
  const auth = needsCode ? '운영진에게 받은 개인 참가 코드를 입력해 주세요. 처음 연결한 디스코드 계정에만 사용할 수 있어요.' : '신청서에 등록한 디스코드 계정으로 참여해 주세요.'
  $('join-help').textContent = data.discordReady
    ? auth + (data.nickname ? ' 서버에서는 ' + data.nickname + ' 닉네임을 사용해요.' : '')
    : data.needsCode ? '신청서의 디스코드 사용자명을 확인해야 해요. 운영진에게 현재 사용자명을 알려 주세요.'
    : '운영진이 디스코드 연결을 준비하고 있어요.'
  nav.open('assignment')
}

function reset() {
  lookupToken++
  participant = ''
  $('name').value = $('code').value = ''
  $('lookup-error').textContent = $('join-error').textContent = ''
  $('members').replaceChildren()
  $('squad-title').textContent = '팀원'
  $('assignment-title').textContent = $('nickname').textContent = $('join-help').textContent = ''
  $('team-full').textContent = $('position').textContent = $('player-name').textContent = $('squad-error').textContent = ''
  passInfo = null
  clearPass()
  delete document.body.dataset.club
  document.body.style.removeProperty('--club')
  $('emblem').removeAttribute('src')
  $('emblem').parentElement.hidden = true
  $('trophy').hidden = false
  $('watermark').textContent = $('join-profile').textContent = ''
  document.querySelectorAll('footer .chosen').forEach(el=>el.classList.remove('chosen'))
  $('team-link').hidden = true
  $('team-link').removeAttribute('href')
  $('team-link').textContent = ''
  $('crest').removeAttribute('src')
  $('squad-crest').removeAttribute('src')
  for (const form of document.forms) {
    if (form.querySelector('[aria-busy=true]')) busy(form, false)
    form.querySelector('input').removeAttribute('aria-invalid')
  }
  $('join-form').querySelector('button').disabled = true
}

async function openSquad() {
  if (!participant) return
  const token = ++lookupToken
  $('loading').hidden = false
  $('members').replaceChildren()
  show('squad')
  const data = await post('/api/lookup', {name: participant, includeTeam: true})
  if (token !== lookupToken) return
  $('loading').hidden = true
  if (data.error || !data.members?.length || data.team !== $('assignment-title').textContent ||
      !data.members.every(member => !!member.name)) {
    $('squad-error').textContent = data.error || '명단을 다시 조회해 주세요.'
    return
  }
  $('member-labels').hidden = false
  for (const member of data.members) {
    const li = document.createElement('li')
    const lane = document.createElement('span')
    const nickname = document.createElement('strong')
    lane.textContent = member.position
    const icon = roleIcon(member.position)
    if (icon) lane.prepend(icon)
    nickname.textContent = member.nickname || '—'
    li.append(lane, nickname)
    if (member.role === data.role && member.nickname === data.nickname) {
      li.className = 'current'
      li.setAttribute('aria-current','true')
      const mark = document.createElement('small')
      mark.textContent = '나'
      nickname.append(mark)
    }
    const name = document.createElement('b')
    name.textContent = member.name
    li.append(name)
    $('members').append(li)
  }
}

const joinStatus = new URLSearchParams(location.search).get('join')
const nav = createNavigation(view => {
  lookupToken++
  const form = $('join-form')
  if (form.querySelector('[aria-busy=true]')) busy(form, false)
  $('code').value = ''
  $('join-error').textContent = ''
  if (view === 'lookup') reset()
  if (view === 'squad') return void openSquad()
  show(view)
})

$('open-squad').addEventListener('click', () => nav.open('squad'))
$('code').addEventListener('input', () => {
  $('code').removeAttribute('aria-invalid')
  $('join-error').textContent = ''
})
$('open-join').addEventListener('click', () => nav.open('join'))
$('squad-back').addEventListener('click', () => nav.back())
$('join-back').addEventListener('click', () => nav.back())
$('home').addEventListener('click', event => {
  event.preventDefault()
  nav.reset()
})
$('reset').addEventListener('click', () => {
  nav.reset()
  $('name').focus({preventScroll:true})
})
// Don't submit an incomplete syllable when Enter commits Korean text.
let composing = false
let finishingEnter = false
$('name').addEventListener('compositionstart', () => { composing = true })
$('name').addEventListener('compositionend', () => { composing = false })
$('name').addEventListener('keydown', event => {
  finishingEnter = event.key === 'Enter' && (event.isComposing || composing || event.keyCode === 229)
  if (finishingEnter) setTimeout(() => { finishingEnter = false }, 0)
})
$('name').addEventListener('blur', () => { composing = false })
$('name').addEventListener('input', () => {
  $('name').removeAttribute('aria-invalid')
  $('lookup-error').textContent = ''
})

$('lookup-form').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  if (form.querySelector('button').disabled) return
  if (composing || finishingEnter) return
  const name = $('name').value.trim().normalize('NFC')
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
  if (!$('code').disabled) {
    $('code').setAttribute('aria-invalid','true')
    $('code').focus({preventScroll:true})
  }
  $('join-error').textContent = data.error || '디스코드 연결 주소를 확인할 수 없어요. 다시 시도해 주세요.'
})

if (joinStatus !== null) showStatus(joinStatus)
