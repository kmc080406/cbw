import test from 'node:test'
import assert from 'node:assert/strict'
import lookup from '../api/lookup.js'
import start from '../api/discord/start.js'
import callback from '../api/discord/callback.js'
import { protect } from '../lib/roster.js'
import { assignment } from '../lib/discord.js'
import { welcomeMessage } from '../lib/welcome.js'

const site = 'https://test.invalid'
const fixtures = [
  { name:'Example A', role:'선수', team:'GEN', position:'미드', nickname:'Example', discordUsername:'test_a' },
  { name:'Example B', role:'선수', team:'GEN', position:'탑', nickname:'Demo', discordId:'12345678900000002' },
  { name:'Example C', role:'코치', team:'GEN' },
  { name:'Example D', role:'해설', discordUsername:'test_d' }
]
const fakeRoles = ['선수','GEN','BLG','운영진','코치','해설'].map((name,i)=>({
  id:'2000000000000000'+i, name, permissions:'0', managed:false
}))
const env = {
  CBW_ORIGIN:site, CBW_SESSION_SECRET:'0'.repeat(32), CBW_ROSTER_JSON:JSON.stringify(fixtures),
  DISCORD_CLIENT_ID:'', DISCORD_CLIENT_SECRET:'', DISCORD_BOT_TOKEN:'test-bot-token',
  BLOB_READ_WRITE_TOKEN:'test-blob-token', UPSTASH_REDIS_REST_URL:'', UPSTASH_REDIS_REST_TOKEN:''
}

test.beforeEach(t=>{
  Object.assign(process.env,env)
  const outbound=t.mock.method(globalThis,'fetch',async()=>{throw new Error('No remote calls expected')})
  t.after(()=>assert.equal(outbound.mock.callCount(),0))
})

async function run(fn, data={}) {
  const req = {method:'POST',headers:{origin:site,'content-type':'application/json'},
    body:{name:'example a'},...data}
  const headers = {}
  const res = {
    setHeader(k,v){headers[k]=v},
    end(s){this.data = s ? JSON.parse(s) : undefined}
  }
  await fn(req,res)
  assert.match(headers['Cache-Control'],/no-store/)
  return { status:res.statusCode, data:res.data, headers }
}
async function lookupCookie(name,origin=site) {
  const res=await run(lookup,{headers:{origin,'content-type':'application/json'},body:{name}})
  assert.equal(res.status,200)
  assert.ok(res.data.members.every(m=>m.name===null))
  return res.headers['Set-Cookie']?.split(';')[0]
}
function reveal(name,cookie,origin=site) {
  return run(lookup,{headers:{origin,cookie,'content-type':'application/json'},body:{name,includeTeam:true}})
}
test('pass reveals only the matching registered spelling for a live lookup',async()=>{
  const card = (name,cookie,extra={})=>run(lookup,{
    headers:{origin:site,'content-type':'application/json',cookie},
    body:{name,includeCard:true,...extra}
  })
  for (const entry of fixtures) {
    const cookie = await lookupCookie(entry.name)
    assert.equal((await card(entry.name,'')).status,403)
    const different = await lookupCookie(entry.name==='Example A'?'Example B':'Example A')
    assert.equal((await card(entry.name,different)).status,403)
    const ok = await card(entry.name.toLowerCase().replace(' ','  '),cookie,{includeTeam:true})
    assert.equal(ok.status,200)
    assert.deepEqual(ok.data,{realName:entry.name})
  }
})

test('a decomposed Korean name resolves to canonical Hangul on a pass without changing the initial response',async()=>{
  const korean='가나다'
  process.env.CBW_ROSTER_JSON=JSON.stringify(protect([{name:korean,role:'해설'}],env.CBW_SESSION_SECRET))
  const name=korean.normalize('NFD')
  const initial=await run(lookup,{body:{name}})
  assert.equal(initial.status,200)
  assert.ok(!('realName' in initial.data))
  const cookie=initial.headers['Set-Cookie'].split(';')[0]
  const result=await run(lookup,{headers:{origin:site,'content-type':'application/json',cookie},body:{name,includeCard:true}})
  assert.deepEqual(result.data,{realName:korean})
})

test('role assignments reject privileged roles and conflicting teams',()=>{
  const {ids,conflict}=assignment(fixtures[0],fakeRoles)
  assert.deepEqual(ids,[fakeRoles[0].id,fakeRoles[1].id])
  assert.equal(conflict({roles:[...ids,'unrelated']}),false)
  assert.equal(conflict({roles:[fakeRoles[2].id]}),true)
  assert.equal(conflict({roles:[fakeRoles[3].id]}),true)
  assert.throws(()=>assignment(fixtures[0],fakeRoles.map(r=>r.name==='GEN'?{...r,permissions:'8'}:r)))
  assert.throws(()=>assignment(fixtures[0],fakeRoles.map(r=>r.name==='GEN'?{...r,managed:true}:r)))
  assert.throws(()=>assignment(fixtures[0],[...fakeRoles,{...fakeRoles[1],id:'2000000000000099'}]))
  assert.throws(()=>assignment(fixtures[0],fakeRoles.filter(r=>r.name!=='GEN')))
})

test('coaches get only their team and coach roles, casters only their caster role',()=>{
  const coach=assignment(fixtures[2],fakeRoles)
  const caster=assignment(fixtures[3],fakeRoles)
  assert.deepEqual(coach.ids,[fakeRoles[4].id,fakeRoles[1].id])
  assert.deepEqual(caster.ids,[fakeRoles[5].id])
  assert.ok(coach.conflict({roles:[fakeRoles[0].id]}))
  assert.ok(caster.conflict({roles:[fakeRoles[1].id]}))
})

test('casters and coaches get role-specific instructions without personal details',()=>{
  const embed=row=>welcomeMessage(row,'test-guild','test-nonce').embeds[0]
  const caster=embed({...fixtures[3],nickname:'not-a-tournament-alias'})
  assert.match(caster.author.name,/CASTER/)
  assert.match(caster.description,/해설준비/)
  const coach=embed({...fixtures[2],nickname:'CoachD'})
  assert.match(coach.author.name,/GEN.*COACH/)
  assert.match(coach.title,/CoachD/)
  assert.match(coach.description,/선수/)
  assert.doesNotMatch(JSON.stringify([caster,coach]),/not-a-tournament-alias|Example|test_d|undefined|null/)
})

test('lookup normalizes spaces and returns display data in position order and Discord readiness',async()=>{
  const res=await run(lookup,{body:{name:'  EXAMPLE  A '}})
  assert.deepEqual(res.data,{role:'선수',team:'GEN',nickname:'Example',position:'미드',
    members:[{role:'선수',name:null,position:'탑',nickname:'Demo'},
      {role:'선수',name:null,position:'미드',nickname:'Example'},
      {role:'코치',name:null,position:'코치',nickname:null}],
    discordReady:true})
  process.env.CBW_ROSTER_JSON=JSON.stringify([...fixtures,fixtures[0]])
  assert.equal((await run(lookup)).status,503)
})

test('lookup and team responses for all roles omit invitations and private Discord details',async()=>{
  for (const {name} of fixtures) {
    const body={name}
    const initial=await run(lookup,{body})
    assert.equal(initial.status,200)
    assert.equal(initial.data.discordReady,true)
    const cookie=initial.headers['Set-Cookie'].split(';')[0]
    const team=await reveal(name,cookie)
    assert.equal(team.status,200)
    assert.doesNotMatch(JSON.stringify([initial.data,team.data]),/inviteUrl|discord\.gg|discord\.com|discordUsername|discordId|test_a|test_d|test-bot-token|test-blob-token/i)
  }
})

test('lookup accepts a configured Upstash store in place of Blob without contacting either',async()=>{
  Object.assign(process.env,{BLOB_READ_WRITE_TOKEN:'',UPSTASH_REDIS_REST_URL:'https://test.upstash.io',
    UPSTASH_REDIS_REST_TOKEN:'test-store-token'})
  const initial=await run(lookup)
  assert.equal(initial.status,200)
  assert.equal(initial.data.discordReady,true)
  assert.doesNotMatch(JSON.stringify(initial),/inviteUrl|discord\.gg|test-store-token|upstash\.io/i)
})

test('missing bot, short secret or incomplete store disables invitations but keeps plain lookup available',async()=>{
  for (const config of [
    {DISCORD_BOT_TOKEN:''},
    {CBW_SESSION_SECRET:'x'.repeat(31)},
    {BLOB_READ_WRITE_TOKEN:''},
    {BLOB_READ_WRITE_TOKEN:'',UPSTASH_REDIS_REST_TOKEN:'test-store-token'},
    {BLOB_READ_WRITE_TOKEN:'',UPSTASH_REDIS_REST_URL:'https://test.upstash.io'}
  ]) {
    Object.assign(process.env,env,config)
    const initial=await run(lookup)
    assert.equal(initial.status,200)
    assert.equal(initial.data.discordReady,false)
    assert.ok(!('inviteUrl' in initial.data))
    const denied=await run(start)
    assert.equal(denied.status,503)
    assert.ok(!('url' in denied.data))
    assert.equal(denied.headers['Set-Cookie'],undefined)
    assert.equal(denied.headers.Location,undefined)
    assert.doesNotMatch(JSON.stringify(denied),/inviteUrl|discord\.gg|test-(store|bot|blob)-token/i)
  }
})

test('invalid requests never disclose the invite or submitted and registered names',async()=>{
  for (const fn of [lookup,start]) {
    for (const [request,status] of [
      [{body:{name:'Missing Person'}},404],
      [{body:{name:''}},400],
      [{body:{name:['Example A']}},400],
      [{body:'{bad'},400],
      [{headers:{origin:'https://other.invalid'}},403],
      [{headers:{origin:site,'content-type':'text/plain'}},415],
      [{method:'GET'},405]
    ]) {
      const response=await run(fn,request)
      assert.equal(response.status,status)
      assert.equal(response.headers['Set-Cookie'],undefined)
      assert.doesNotMatch(JSON.stringify(response),/Missing Person|Example [ABCD]|test_a|discord\.gg|inviteUrl|test-(bot|blob)-token/i)
    }
  }
})

test('legacy callbacks discard state and redirect home without exchanging codes',async()=>{
  for (const suffix of ['','?code=unused&state=ignored','?error=access_denied&redirect=https://other.invalid']) {
    const response=await run(callback,{method:'GET',headers:{cookie:'__Host-cbw=old-state'},
      url:'/api/discord/callback'+suffix})
    assert.equal(response.status,303)
    assert.equal(response.headers.Location,'/')
    assert.match(response.headers['Set-Cookie'],/^__Host-cbw=;.*Max-Age=0/)
    assert.equal(response.data,undefined)
    assert.doesNotMatch(JSON.stringify(response),/old-state|unused|ignored|access_denied|other\.invalid|discord\.gg/)
  }
})

test('protected registrations omit names and usernames and preserve lookup and Discord readiness',async()=>{
  const rows=protect(fixtures,env.CBW_SESSION_SECRET)
  rows[0].codeHash='a'.repeat(64)
  assert.ok(!('codeHash' in protect(rows,env.CBW_SESSION_SECRET)[0]))
  const encoded=JSON.stringify(rows)
  assert.doesNotMatch(encoded,/Example [ABCD]|test_a|test_d/)
  assert.ok(rows[0].nameHash && rows[0].discordUsernameHash)
  assert.throws(()=>protect([...rows,{...fixtures[0],name:'  example  a  '}],env.CBW_SESSION_SECRET))
  assert.throws(()=>protect([...rows,{name:'Extra',role:'해설',discordUsername:'test_d'}],env.CBW_SESSION_SECRET))
  process.env.CBW_ROSTER_JSON=encoded
  const info=await run(lookup,{body:{name:' EXAMPLE A '}})
  assert.equal(info.data.nickname,'Example')
  assert.equal(info.data.discordReady,true)
  assert.doesNotMatch(JSON.stringify(info.data),/needsCode|codeHash|inviteUrl|discord\.gg/)
  delete process.env.CBW_SESSION_SECRET
  assert.equal((await run(lookup)).status,503)
  process.env.CBW_ROSTER_JSON=JSON.stringify(fixtures)
  assert.equal((await run(lookup)).data.nickname,'Example')
})
test('explicit team lookup decrypts only the same team, coach last, no foreign metadata',async()=>{
  const plain=[...fixtures,{role:'선수',name:'Other Person',team:'DK',position:'탑',nickname:'Other',discordUsername:'foreign'}]
  const rows=protect(plain,env.CBW_SESSION_SECRET)
  const fresh=protect(plain,env.CBW_SESSION_SECRET)
  assert.notEqual(rows[0].nameEnc,fresh[0].nameEnc)
  assert.equal(rows[0].nameHash,fresh[0].nameHash)
  rows.at(-1).nameEnc='broken'
  process.env.CBW_ROSTER_JSON=JSON.stringify(rows)
  const show=async(name='Example C')=>reveal(name,await lookupCookie(name))
  const hidden=await run(lookup,{body:{name:'Example C',includeTeam:'true'}})
  assert.ok(hidden.data.members.every(m=>m.name===null))
  const {data}=await show()
  assert.deepEqual(data.members.map(m=>m.name),['Example B','Example A','Example C'])
  assert.equal(data.members.at(-1).position,'코치')
  assert.doesNotMatch(JSON.stringify(data),/Other|foreign|Hash|Enc|discordUsername|discordId|test_a/)
  assert.deepEqual((await show('Example D')).data.members,[])
  assert.equal((await show('Other Person')).status,503)
  rows[0].nameEnc=rows[1].nameEnc
  process.env.CBW_ROSTER_JSON=JSON.stringify(rows)
  assert.equal((await show()).status,503)
  process.env.CBW_ROSTER_JSON=JSON.stringify(rows.map(({nameEnc,...rest})=>rest))
  const previous=await show()
  assert.ok(previous.data.members.every(m=>m.name===null))
  assert.equal(previous.data.members[0].nickname,'Demo')
})
test('lookup cookie requires same person and team, stays independent of Discord and other tabs',async t=>{
  const first=await run(lookup)
  assert.match(first.headers['Set-Cookie'],/^__Secure-cbw-lookup-.+; Path=\/api\/lookup; Max-Age=600; HttpOnly; SameSite=Strict; Secure$/)
  assert.doesNotMatch(first.headers['Set-Cookie'],/Example|test_a|\bGEN\b/)
  assert.equal((await run(lookup,{body:{name:'missing'}})).headers['Set-Cookie'],undefined)
  const a=first.headers['Set-Cookie'].split(';')[0]
  const b=await lookupCookie('Example B')
  const discord='__Host-cbw=obsolete'
  assert.notEqual(a.split('=')[0],b.split('=')[0])
  const jar=[discord,b,a].join('; ')
  const seen=await reveal('  EXAMPLE A  ',jar)
  assert.equal(seen.data.members[0].name,'Example B')
  assert.equal(seen.headers['Set-Cookie'],undefined)
  assert.equal((await reveal('Example B',jar)).status,200)
  const changed=a.slice(0,-1)+(a.endsWith('z')?'x':'z')
  for (const invalid of [undefined,'',b,changed,discord,'invalid']) {
    const failed=await reveal('Example A',invalid)
    assert.equal(failed.status,403)
    assert.equal(failed.data.error,'이름을 다시 조회해 주세요.')
    assert.equal(failed.headers['Set-Cookie'],undefined)
  }
  process.env.CBW_ROSTER_JSON=JSON.stringify(fixtures.map((p,i)=>i?p:{...p,team:'DK'}))
  assert.equal((await reveal('Example A',a)).status,403)
  process.env.CBW_ROSTER_JSON=env.CBW_ROSTER_JSON
  const later=Date.now()+600001
  t.mock.method(Date,'now',()=>later)
  assert.equal((await reveal('Example A',a)).status,403)
})
test('local plaintext preview still requires a lookup and hosted sites never use its fallback secret',async()=>{
  delete process.env.CBW_SESSION_SECRET
  const previous = ['NODE_ENV','VERCEL','VERCEL_ENV'].map(key=>[key,process.env[key]])
  try {
    for (const [key] of previous) delete process.env[key]
    assert.equal(await lookupCookie('Example A'),undefined)
    assert.equal((await reveal('Example A')).status,403)
    const origin = process.env.CBW_ORIGIN='http://127.0.0.1:4376'
    const cookie=await lookupCookie('Example A',origin)
    assert.match(cookie,/^cbw-lookup-/)
    assert.equal((await reveal('Example A',undefined,origin)).status,403)
    assert.equal((await reveal('Example A',cookie,origin)).data.members[0].name,'Example B')
    process.env.NODE_ENV='production'
    assert.equal((await reveal('Example A',cookie,origin)).status,403)
    process.env.NODE_ENV='development'
    process.env.VERCEL='1'
    assert.equal((await reveal('Example A',cookie,origin)).status,403)
  } finally {
    for (const [key,value] of previous) {
      if (value===undefined) delete process.env[key]
      else process.env[key]=value
    }
  }
})
test('failed guesses are capped independently from normal shared-school traffic',async()=>{
  const headers={origin:site,'content-type':'application/json','x-real-ip':'192.0.2.2'}
  for (let i=0;i<37;i++) assert.equal((await run(lookup,{headers})).status,200)
  for (let i=0;i<12;i++) assert.equal((await run(lookup,{headers,body:{name:'No '+i}})).status,404)
  assert.equal((await run(lookup,{headers})).status,429)
  assert.equal((await run(start,{headers})).status,429)
  assert.equal((await run(lookup)).status,200)
})
