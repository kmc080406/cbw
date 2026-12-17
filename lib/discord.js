import { hasDiscordAccount, hasStore, mac, origin, roles, roster, snowflake, teams, usernameKey } from './roster.js'
import { bindBlob } from './bindings.js'
import { arrivalChannel, tournamentSite, welcomeMessage } from './welcome.js'

const env = process.env
const guild = '1583101646051741768'
const root = 'https://discord.com/api/v10'
const base = root+'/guilds/'+guild
const tokenURL = 'https://discord.com/api/oauth2/token'
const agent = 'DiscordBot (https://github.com/kmc080406/cbw, 1.0.0)'

class DiscordFailure extends Error {
  constructor(status) {
    super('Discord request failed')
    this.status = status
  }
}

async function request(url, options={}, timeout=5500, retry=true) {
  const discord = url.startsWith('https://discord.com/api/')
  const headers = discord ? {
    'User-Agent':agent,
    'Content-Type':options.body instanceof URLSearchParams ? 'application/x-www-form-urlencoded' : 'application/json',
    ...options.headers
  } : options.headers
  const response = await fetch(url, { ...options, headers, redirect: 'error', signal: AbortSignal.timeout(timeout) })
  // A callback may retry a transient read once, never replay grants or writes.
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
    if (discord) throw new DiscordFailure(response.status)
    throw new Error('Service unavailable')
  }
  return response.status === 204 || url === tokenURL+'/revoke' ? null : response.json()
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
  // A registration without a Discord identity must stay bound to its first account.
  if (!hasStore()) return hasDiscordAccount(row)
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

function matches(row, user) {
  if (!snowflake(user.id) || user.bot || user.system) return false
  if (row.discordId) return row.discordId === user.id
  // Display names are not unique. Only Discord's username is checked.
  const usernameHash = usernameKey(user.username)
  if (row.discordUsernameHash && (row.discordUsernameHash !== usernameHash ||
      (user.discriminator && user.discriminator !== '0'))) return false
  return !roster().some(other => other.nameHash !== row.nameHash &&
    (other.discordId === user.id || other.discordUsernameHash === usernameHash))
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
  // Concurrent callbacks for the same registration share one short, opaque
  // Discord nonce. Do not retry a welcome or block admission on a failed post.
  const nonce = mac('welcome:'+row.nameHash).slice(0,24)
  await request(root+'/channels/'+arrivalChannel+'/messages', {
    method: 'POST',
    headers: { Authorization:'Bot '+env.DISCORD_BOT_TOKEN },
    body: JSON.stringify(welcomeMessage(row,guild,nonce))
  }, 1800, false)
}

async function join(row,token) {
  let stage = 'grant'
  try {
    const user = await request(root+'/users/@me', { headers: { Authorization:'Bearer '+token } })
    if (!matches(row,user)) return 'mismatch'
    stage = 'assignment'
    const { ids, conflict } = assignment(row, await bot('/roles'))
    stage = 'storage'
    if (!await bind(row,user)) return 'mismatch'

    stage = 'membership'
    const path = '/members/'+user.id
    // Join without granting access until Discord's screening result is known.
    let member = await bot(path,'PUT',{access_token:token})
    if (!member) member = await bot(path)
    if (member.pending) return 'pending'
    if (conflict(member)) return 'mismatch'
    stage = 'assignment'
    const rename = row.role === '선수' || (row.role === '코치' && row.nickname)
    if (rename && member.nick !== row.nickname)
      await bot(path,'PATCH',{ nick: row.nickname })
    // Never overwrite unrelated roles. Team access is granted last.
    const missing = ids.filter(id=>!member.roles.includes(id))
    for (const id of missing) await bot(path+'/roles/'+id,'PUT')
    member = await bot(path)
    if (member.pending) return 'pending'
    if (conflict(member) || !ids.every(id=>member.roles.includes(id)) ||
        (rename && member.nick !== row.nickname)) return 'assignment'
    if (missing.length) await welcome(row).catch(()=>console.warn('CBW welcome could not be confirmed.'))
    return 'success'
  } catch (err) {
    if (err instanceof DiscordFailure && err.status === 429) return 'throttled'
    if (stage === 'grant' && !(err instanceof DiscordFailure && err.status === 401)) return 'error'
    return stage
  }
}

export async function authorize(row,code) {
  const credentials = { client_id:env.DISCORD_CLIENT_ID,client_secret:env.DISCORD_CLIENT_SECRET }
  let token
  try {
    token = await request(tokenURL, {
      method:'POST',
      body:new URLSearchParams({
        ...credentials, grant_type:'authorization_code', code,
        redirect_uri: origin()+'/api/discord/callback'
      })
    })
  } catch (err) {
    if (err instanceof DiscordFailure && err.status === 429) return 'throttled'
    if (err instanceof DiscordFailure && err.status === 400) return 'grant'
    return 'error'
  }
  if (!token.access_token) return 'error'
  try {
    const scopes = token.scope?.split(' ') ?? []
    if (!scopes.includes('identify') || !scopes.includes('guilds.join')) return 'grant'
    return await join(row,token.access_token)
  } finally {
    // This application only needs the grant for this one operation.
    const auth = Buffer.from(credentials.client_id+':'+credentials.client_secret).toString('base64')
    await request(tokenURL+'/revoke', {
      method:'POST', headers:{ Authorization:'Basic '+auth },
      body:new URLSearchParams({ token:token.access_token, token_type_hint:'access_token' })
    },2000).catch(()=>console.warn('Discord token revocation could not be confirmed.'))
  }
}
