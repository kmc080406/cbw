// Optional preflight. No participant credentials, memberships or roles are modified.
import { assignment } from './lib/discord.js'
import { roster, ready, roles, teams } from './lib/roster.js'
import { put, get, del, head } from '@vercel/blob'
import { writeRevision } from './lib/bindings.js'
import { randomUUID } from 'node:crypto'

const env = process.env
if (env.CBW_VERIFY_DISCORD !== '1') process.exit(0)
const app = env.DISCORD_CLIENT_ID
const guild = '1583101646051741768'
const root = 'https://discord.com/api'
const check = (test, label) => { if (!test) throw new Error('Preflight failed: ' + label) }

async function discord(path, label) {
  const headers = {
    Authorization: 'Bot ' + env.DISCORD_BOT_TOKEN,
    'User-Agent': 'DiscordBot (https://github.com/kmc080406/cbw, 1.0.0)'
  }
  const response = await fetch(root+path, {headers,redirect:'error',signal:AbortSignal.timeout(10000)})
  check(response.ok, label + ' HTTP ' + response.status)
  return response.json()
}

const all = roster()
check(all.every(ready), 'missing configuration')
const bot = await discord('/v10/users/@me', 'bot')
check(bot.id === app && bot.bot, 'app identity')
const available = await discord('/v10/guilds/'+guild+'/roles', 'server roles')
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
const sample = await discord('/v10/guilds/'+guild+'/members?limit=1','member access')
check(Array.isArray(sample) && sample.length===1,'member access')
console.log('CBW: direct invite member access verified')
if (env.BLOB_READ_WRITE_TOKEN) {
  const path = 'cbw/preflight/' + randomUUID() + '.json'
  const payload = JSON.stringify(Array.from({length:37},()=>[randomUUID(),randomUUID()]))
  const write = data => put(path, payload, {access:'private',addRandomSuffix:false,contentType:'application/json',...data})
  try {
    let result = await write({allowOverwrite:false})
    try {
      const first = await get(path,{access:'private',useCache:false})
      check(first?.statusCode===200 && await new Response(first.stream).text()===payload,'full-size read')
      result = await write({ifMatch:await writeRevision({head},path,first.blob.etag)})
      const read = await get(path,{access:'private',useCache:false})
      check(read?.statusCode===200 && await writeRevision({head},path,read.blob.etag)===result.etag &&
        await new Response(read.stream).text()===payload,'private store read')
    } finally {
      await del(result.url, {ifMatch:result.etag})
    }
  } catch {
    throw new Error('CBW: private storage check failed')
  }
  console.log('CBW: private storage write, conditional update, read and cleanup verified')
}
