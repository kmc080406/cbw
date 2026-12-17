// Optional preflight. No participant credentials, memberships or roles are modified.
import { assignment } from './lib/discord.js'
import { roster, ready, needsCode, roles, teams } from './lib/roster.js'
import { put, get, del } from '@vercel/blob'
import { randomUUID } from 'node:crypto'

const env = process.env
if (env.CBW_VERIFY_DISCORD !== '1') process.exit(0)
const app = env.DISCORD_CLIENT_ID
const guild = '1583101646051741768'
const root = 'https://discord.com/api'
const auth = 'Basic ' + Buffer.from(app + ':' + env.DISCORD_CLIENT_SECRET).toString('base64')
const check = (test, label) => { if (!test) throw new Error('Preflight failed: ' + label) }

async function discord(path, form, label) {
  const headers = {
    Authorization: form ? auth : 'Bot ' + env.DISCORD_BOT_TOKEN,
    'User-Agent': 'DiscordBot (https://github.com/kmc080406/cbw, 1.0.0)'
  }
  const response = await fetch(root+path, {headers, method: form ? 'POST' : 'GET',
    body:form ? new URLSearchParams(form) : undefined, redirect:'error', signal:AbortSignal.timeout(10000)})
  check(response.ok, label + ' HTTP ' + response.status)
  return path.endsWith('/revoke') ? null : response.json()
}

const all = roster()
check(all.filter(r=>!needsCode(r)).every(ready), 'missing configuration')
const bot = await discord('/v10/users/@me', null, 'bot')
check(bot.id === app && bot.bot, 'app identity')
const available = await discord('/v10/guilds/'+guild+'/roles', null, 'server roles')
const botRole = available.find(r=>r.tags?.bot_id===app && r.managed)
check(botRole && BigInt(botRole.permissions) === 402653185n, 'bot permissions')
const staff = available.find(r=>r.name==='운영진')
check(staff && staff.position>botRole.position,'staff hierarchy')
const targets = available.filter(r=>[...teams,...roles].includes(r.name))
check(targets.length===teams.length+roles.length && targets.every(r=>r.position<botRole.position),'participant hierarchy')
console.log('CBW: bot identity, three permissions and hierarchy verified')
for (const row of all) {
  try { assignment(row, available) } catch {
    const everyone = available.find(r=>r.id===guild)
    const masks=targets.filter(r=>[row.team,row.role].includes(r.name)).map(r=>r.permissions)
    throw new Error('Role policy mismatch: everyone=' + everyone?.permissions + ', role masks=' + masks.join(','))
  }
}
console.log('CBW: verified role assignments for '+all.length+' registrations, '+ all.filter(ready).length+' ready')
const token = await discord('/oauth2/token',{grant_type:'client_credentials',scope:'identify'},'client credentials')
check(token.access_token, 'app token')
await discord('/oauth2/token/revoke',{token:token.access_token, token_type_hint:'access_token'},'revocation')
console.log('CBW: OAuth client verified and test grant revoked')
check(all.every(ready),'incomplete account verification settings')
if (env.BLOB_READ_WRITE_TOKEN) {
  const path = 'cbw/preflight/' + randomUUID() + '.txt'
  const write = data => put(path, 'test', {access:'private',addRandomSuffix:false,...data})
  try {
    let result = await write({allowOverwrite:false})
    try {
      result = await write({ifMatch:result.etag,allowOverwrite:true})
      const read = await get(path,{access:'private',useCache:false})
      check(read?.statusCode===200 && read.blob.etag===result.etag &&
        await new Response(read.stream).text()==='test','private store read')
    } finally {
      await del(result.url, {ifMatch:result.etag})
    }
  } catch {
    throw new Error('CBW: private storage check failed')
  }
  console.log('CBW: private storage write, conditional update, read and cleanup verified')
}
