import { hasStore, mac, origin, roles, snowflake, teams } from './roster.js'
import { bindBlob } from './bindings.js'
import { arrivalChannel, tournamentSite, welcomeMessage } from './welcome.js'

const env = process.env
const guild = '1583101646051741768'
const root = 'https://discord.com/api/v10'
const base = root+'/guilds/'+guild
const entrance = '1583149923036172479'
const agent = 'DiscordBot (https://github.com/kmc080406/cbw, 1.0.0)'

class DiscordFailure extends Error {
  constructor(status,retryAfter) {
    super('Discord request failed')
    this.status = status
    this.retryAfter = retryAfter
  }
}

async function request(url, options={}, timeout=5500, retry=true) {
  const discord = url.startsWith('https://discord.com/api/')
  const headers = discord ? {
    'User-Agent':agent,
    'Content-Type':'application/json',
    ...options.headers
  } : options.headers
  const response = await fetch(url, { ...options, headers, redirect: 'error', signal: AbortSignal.timeout(timeout) })
  // Retry a transient read once. Never replay a write here.
  if (discord && retry && (!options.method || options.method === 'GET') &&
      [429,502,503,504].includes(response.status)) {
    const seconds = response.headers.get('Retry-After') ?? (response.status === 429
      ? (await response.json().catch(()=>null))?.retry_after : 0.15)
    const wait = Math.ceil(Number(seconds)*1000)
    if (Number.isFinite(wait) && wait >= 0 && wait <= 2500) {
      await new Promise(resolve=>setTimeout(resolve,wait+50))
      return request(url,options,timeout,false)
    }
  }
  if (!response.ok) {
    if (discord) throw new DiscordFailure(response.status,response.headers.get('Retry-After'))
    throw new Error('Service unavailable')
  }
  return response.status === 204 ? null : response.json()
}

function bot(path, method='GET', data) {
  return request(base+path, {
    method,
    headers: { Authorization: 'Bot '+env.DISCORD_BOT_TOKEN, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data)
  })
}

// An atomic two-way binding allows retry with the same account but never a
// second claimant. The store gets keyed hashes only, never names or tokens.
const claimScript = `
local user = redis.call("GET",KEYS[1])
local entry = redis.call("GET",KEYS[2])
if (user and user ~= ARGV[1]) or (entry and entry ~= ARGV[2]) then return 0 end
redis.call("MSET", KEYS[1], ARGV[1], KEYS[2], ARGV[2])
return 1`

async function bind(row,user) {
  // Every registration uses the same persistent claim, including old survey IDs.
  if (!hasStore()) throw new Error('Binding store unavailable')
  const entry = mac('registration:'+row.nameHash)
  const id = mac('discord:'+user.id)
  if (env.BLOB_READ_WRITE_TOKEN) return bindBlob(entry,id)
  const result = await request(env.UPSTASH_REDIS_REST_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer '+env.UPSTASH_REDIS_REST_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(['EVAL',claimScript,'2','cbw:{2026}:entry:'+entry,'cbw:{2026}:id:'+id,id,entry])
  })
  if (![0,1].includes(result.result)) throw new Error('Storage unavailable')
  return result.result === 1
}

export function assignment(row, available) {
  const targets = [row.role]
  if (row.team) targets.push(row.team)
  const allowed = [...roles,...teams]
  // Discord's default for new roles can be the guild's @everyone bitfield.
  // Accept its subsets only. Never allow moderation or administration bits.
  const baseline = BigInt(available.find(r=>r.id===guild && r.name==='@everyone')?.permissions ?? 0)
  const privileged = [1,2,3,4,5,7,13,19,22,23,24,27,28,29,30,33,34,40,41,51,52]
    .reduce((mask,bit)=>mask | (1n << BigInt(bit)),0n)
  const restricted = new Set(available.filter(r=>allowed.includes(r.name)||r.name==='운영진').map(r=>r.id))
  const ids = targets.map(name=>{
    const found = available.filter(r=>r.name===name)
    // Only channel-level overrides grant access to the two team channels.
    if (!allowed.includes(name) || found.length !== 1 || !snowflake(found[0].id) ||
        found[0].managed || found[0].id === guild || !/^\d+$/.test(found[0].permissions) ||
        (BigInt(found[0].permissions) & (~baseline | privileged)) !== 0n)
      throw new Error('Role not safe to assign')
    return found[0].id
  })
  return { ids, conflict: member => member.roles.some(id=>restricted.has(id) && !ids.includes(id)) }
}

async function welcome(row) {
  if (env.VERCEL_ENV !== 'production' || origin() !== tournamentSite) return
  // Concurrent joins for the same registration share one short, opaque
  // Discord nonce. Do not retry a welcome or block admission on a failed post.
  const nonce = mac('welcome:'+row.nameHash).slice(0,24)
  await request(root+'/channels/'+arrivalChannel+'/messages', {
    method: 'POST',
    headers: { Authorization:'Bot '+env.DISCORD_BOT_TOKEN },
    body: JSON.stringify(welcomeMessage(row,guild,nonce))
  }, 1800, false)
}

// A Discord invite can attach a role, but it cannot set a server nickname.
// Use an opaque, zero-permission role as the receipt for a single roster entry.
// Only a verified member carrying this role can trigger the normal assignment.
const receiptName = row => 'CBW · '+mac('arrival:'+row.nameHash).slice(0,12)
const safeReceipt = (role,row) => role?.name === receiptName(row) && snowflake(role.id) &&
  role.id !== guild && role.permissions === '0' && !role.managed && !role.tags && !role.mentionable && !role.hoist
const pauseFor = ms => new Promise(done=>setTimeout(done,ms))
const creating = new Map()

async function makeInvite(row) {
  const available = await bot('/roles')
  assignment(row,available)
  // Give each independently issued invite a fresh ID. An expired invite's
  // cleanup must never invalidate a newer invitation for the same seat.
  const marker = await bot('/roles','POST',{
    name:receiptName(row), permissions:'0', mentionable:false, hoist:false
  })
  if (!safeReceipt(marker,row) || available.some(r=>r.id===marker.id)) throw new Error('Invalid receipt')
  try {
    const invite = await request(root+'/channels/'+entrance+'/invites',{
      method:'POST', headers:{Authorization:'Bot '+env.DISCORD_BOT_TOKEN},
      body:JSON.stringify({max_uses:1,max_age:180,temporary:false,unique:true,role_ids:[marker.id]})
    })
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(invite?.code || '') || invite.guild?.id !== guild ||
        invite.channel?.id !== entrance || invite.max_uses !== 1 || invite.max_age !== 180 ||
        invite.roles?.length !== 1 || invite.roles[0].id !== marker.id)
      throw new Error('Unverified Discord invite')
    return {url:'https://discord.gg/'+invite.code,markerId:marker.id}
  } catch (error) {
    await discardEmptyReceipt(row,marker.id)
    throw error
  }
}

export async function issueInvite(row) {
  if (!row?.nameHash || !hasStore()) throw new Error('Missing registration')
  if (creating.has(row.nameHash)) return creating.get(row.nameHash)
  const work = makeInvite(row)
  creating.set(row.nameHash,work)
  try { return await work } finally { creating.delete(row.nameHash) }
}

// Concurrent requests on a single worker can share an in-flight Discord read.
// Never persist the member list or infer identity from join order or usernames.
let listing
function listMembers() {
  if (!listing) listing = bot('/members?limit=1000').finally(()=>{ listing=undefined })
  return listing
}

async function discardEmptyReceipt(row,markerId,retry=true) {
  // Scope cleanup to this exact bot-created role, never just a name or prefix.
  // A failed check should leave the receipt intact without undoing admission.
  try {
    const current = (await bot('/roles')).find(r=>r.id===markerId)
    if (!safeReceipt(current,row)) return
    const members = await bot('/members?limit=1000')
    if (!Array.isArray(members) || members.length>=1000 ||
        members.some(m=>!Array.isArray(m.roles) || m.roles.includes(markerId))) return
    await bot('/roles/'+markerId,'DELETE')
  } catch (err) {
    if (err.status===404) return
    const seconds = Number(err.retryAfter ?? 2)
    if (retry && err.status===429 && seconds>=0 && seconds<=8) {
      await pauseFor(Math.ceil(seconds*1000)+100)
      return discardEmptyReceipt(row,markerId,false)
    }
    console.warn('CBW: receipt cleanup could not be confirmed')
  }
}

async function applyReceipt(row,markerId,userId) {
  const path = '/members/'+userId
  const [available,member] = await Promise.all([bot('/roles'),bot(path)])
  if (!safeReceipt(available.find(r=>r.id===markerId),row)) return 'conflict'
  if (member?.user?.id !== userId || member.user.bot || member.user.system ||
      !member.roles.includes(markerId) || member.pending) return 'pending'
  const {ids,conflict} = assignment(row,available)
  const clear = () => bot(path+'/roles/'+markerId,'DELETE')
  if (conflict(member) || !await bind(row,member.user)) {
    await clear()
    return 'conflict'
  }
  const rename = row.role === '선수' || (row.role === '코치' && row.nickname)
  if (rename && member.nick !== row.nickname) await bot(path,'PATCH',{nick:row.nickname})
  const missing = ids.filter(id=>!member.roles.includes(id))
  for (const id of missing) await bot(path+'/roles/'+id,'PUT')
  const verified = await bot(path)
  if (verified.pending || conflict(verified) || !ids.every(id=>verified.roles.includes(id)) ||
      (rename && verified.nick !== row.nickname)) return 'pending'
  if (missing.length) await welcome(row).catch(()=>console.warn('CBW: welcome unavailable'))
  await clear()
  return 'success'
}

export async function watchInvite(row,markerId,{pause=pauseFor,timeout=210000}={}) {
  if (!snowflake(markerId)) throw new Error('Invalid receipt ID')
  const started = Date.now()
  let failures = 0
  while (Date.now()-started < timeout) {
    try {
      const members = await listMembers()
      const found = members.filter(m=>m.roles.includes(markerId) && snowflake(m.user?.id) &&
        !m.user.bot && !m.user.system)
      if (found.length > 1) return 'ambiguous'
      if (found.length === 1 && !found[0].pending) {
        const status = await applyReceipt(row,markerId,found[0].user.id)
        if (status !== 'pending') {
          await discardEmptyReceipt(row,markerId)
          return status
        }
      }
      failures = 0
    } catch (e) {
      if (++failures >= 5) throw e
    }
    await pause(failures ? 4500 : Date.now()-started < 30000 ? 2400 : 4900)
  }
  await discardEmptyReceipt(row,markerId)
  return 'expired'
}
