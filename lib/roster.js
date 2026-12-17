import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

export const teams = ['GEN', 'BLG', 'DK', 'IG', 'T1', 'HLE', 'LYON']
export const positions = ['탑', '정글', '미드', '원딜', '서포터']
export const roles = ['선수', '코치', '해설']
export const snowflake = id => typeof id === 'string' && /^\d{17,20}$/.test(id)
const normalize = name => name.normalize('NFKC').replace(/\s+/gu, '').toLowerCase()
const env = process.env

const validDigest = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
function nameKey(name,secret) {
  return mac('name:'+normalize(name),secret)
}
export function usernameKey(username,secret=env.CBW_SESSION_SECRET) {
  return mac('username:'+username,secret)
}
function encryptionKey(secret) {
  return hkdfSync('sha256',secret,'cbw:2026','roster:name:v1',32)
}
function associatedData({nameHash,team,role,position}) {
  return Buffer.from(JSON.stringify([nameHash,team,role,position]))
}
function sealName(name,row,secret) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm',encryptionKey(secret),nonce)
  cipher.setAAD(associatedData(row))
  return Buffer.concat([nonce,cipher.update(name,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64url')
}
export function revealName(row) {
  if (row.name != null) return row.name
  if (row.nameEnc == null) return null // v1 hash-only roster
  const packed = Buffer.from(row.nameEnc,'base64url')
  if (packed.length < 29) throw new Error('Invalid encrypted name')
  const secret = env.CBW_SESSION_SECRET
  const decipher = createDecipheriv('aes-256-gcm',encryptionKey(secret),packed.subarray(0,12))
  decipher.setAAD(associatedData(row))
  decipher.setAuthTag(packed.subarray(-16))
  const name = Buffer.concat([decipher.update(packed.subarray(12,-16)),decipher.final()]).toString('utf8')
  if (!equal(nameKey(name,secret),row.nameHash)) throw new Error('Invalid registration')
  return name
}
function secureRow(row,secret) {
  const { name, discordUsername, role, team, position, nickname, discordId, codeHash } = row
  if ((name != null && row.nameHash != null) || (discordUsername && row.discordUsernameHash))
    throw new Error('Ambiguous identity')
  if (name != null && !normalize(name)) throw new Error('Missing name')
  if (discordUsername && (!/^[a-z0-9._]{2,32}$/.test(discordUsername) || discordUsername.includes('..')))
    throw new Error('Invalid Discord username')
  const nameHash = name == null ? row.nameHash : nameKey(name,secret)
  const discordUsernameHash = discordUsername ? usernameKey(discordUsername,secret) : row.discordUsernameHash
  if (!validDigest(nameHash) || (discordUsernameHash != null && !validDigest(discordUsernameHash)))
    throw new Error('Invalid identity digest')
  // Allowlist fields so a local source file cannot carry additional personal data to production.
  const result = { nameHash, discordUsernameHash, role, team, position, nickname, discordId, codeHash }
  result.nameEnc = name == null ? row.nameEnc : sealName(name,result,secret)
  return result
}

export function protect(rows,secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('A long session secret is required')
  return validate(rows.map(row=>secureRow(row,secret)))
}

export function roster() {
  const rows = JSON.parse(env.CBW_ROSTER_JSON)
  if (env.CBW_SESSION_SECRET?.length >= 32) return protect(rows,env.CBW_SESSION_SECRET)
  if (rows.some(row=>row.nameHash != null || row.discordUsernameHash != null))
    throw new Error('Missing session secret')
  return validate(rows)
}

function validate(rows) {
  const seen = new Set()
  function unique(key) {
    if (seen.has(key)) throw new Error('Duplicate registration')
    seen.add(key)
  }
  if (!Array.isArray(rows) || !rows.length) throw new Error('Missing roster')
  for (const row of rows) {
    const { name, role, team, nickname, position, discordUsername, discordId, codeHash } = row
    if (!roles.includes(role) || (team != null && !teams.includes(team)))
      throw new Error('Invalid registration')
    const key = row.nameHash || normalize(name)
    if (!key) throw new Error('Missing name')
    unique('name:' + key)
    if (role === '선수') {
      if (!team || !positions.includes(position) || typeof nickname !== 'string' ||
          !/^[A-Za-z0-9_.-]{1,32}$/.test(nickname)) throw new Error('Invalid player')
      unique(team + ':' + position)
      unique('nick:' + nickname.toLowerCase())
    }
    if (role === '코치' && nickname && (typeof nickname !== 'string' ||
        !/^[\p{L}\p{N}_. -]{1,32}$/u.test(nickname) || !nickname.trim()))
      throw new Error('Invalid coach nickname')
    if (role === '해설' && team != null) throw new Error('Unexpected team')
    if (discordId) {
      if (!snowflake(discordId)) throw new Error('Invalid ID')
      unique('id:' + discordId)
    }
    if (row.discordUsernameHash) unique('user:' + row.discordUsernameHash)
    else if (discordUsername) {
      if (!/^[a-z0-9._]{2,32}$/.test(discordUsername) || discordUsername.includes('..'))
        throw new Error('Invalid Discord username')
      unique('user:' + discordUsername)
    }
    if (codeHash) {
      if (!/^[a-f0-9]{64}$/.test(codeHash)) throw new Error('Invalid code digest')
      unique('code:' + codeHash)
    }
  }
  return rows
}

export function origin() {
  const url = new URL(env.CBW_ORIGIN)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' &&
      ['127.0.0.1', 'localhost'].includes(url.hostname))) throw new Error('Unsafe origin')
  if (url.origin !== env.CBW_ORIGIN.replace(/\/$/, '')) throw new Error('Invalid site URL')
  return url.origin
}

export const needsCode = row => !row.discordId && !row.discordUsername && !row.discordUsernameHash
export function hasStore() {
  return Boolean(env.BLOB_READ_WRITE_TOKEN) ||
    (/^https:\/\/[a-z0-9.-]+\.upstash\.io\/?$/.test(env.UPSTASH_REDIS_REST_URL ?? '') &&
    Boolean(env.UPSTASH_REDIS_REST_TOKEN))
}
export function ready(row) {
  return Boolean(snowflake(env.DISCORD_CLIENT_ID) && env.DISCORD_CLIENT_SECRET &&
    env.DISCORD_BOT_TOKEN && env.CBW_SESSION_SECRET?.length >= 32 &&
    (!needsCode(row) || (row.codeHash && hasStore())))
}

export function details(row, all, includeTeam = false) {
  const player = row.role === '선수'
  const coach = row.role === '코치'
  const rank = p => p.role === '코치' ? positions.length : positions.indexOf(p.position)
  return {
    role: row.role,
    team: row.team ?? null,
    position: player ? row.position : coach ? '코치' : null,
    nickname: player || coach ? row.nickname || null : null,
    members: row.team ? all.filter(p => p.team === row.team && (p.role === '선수' || p.role === '코치'))
      .sort((a,b) => rank(a) - rank(b))
      .map(p => ({ name:includeTeam === true ? revealName(p) : null, role:p.role, position:p.role === '코치' ? '코치' : p.position,
        nickname:p.nickname || null })) : [],
    needsCode: needsCode(row), discordReady: ready(row)
  }
}

export function commonHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
}
function json(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

// Give shared school networks plenty of successful lookups, but cap misses
// across both lookup and OAuth start. Add an edge limit for multiple workers.
const buckets = new Map()
export function limited(req, route, miss=false) {
  const source = req.headers['x-real-ip'] || req.socket?.remoteAddress || 'local'
  const key = route + ':' + createHash('sha256').update(String(source)).digest('hex')
  const now = Date.now()
  if (!buckets.has(key) || buckets.get(key).until <= now) {
    if (buckets.size >= 2048) for (const [k,b] of buckets) if (b.until <= now) buckets.delete(k)
    if (buckets.size >= 2048) return true
    buckets.set(key, { hits: 0, until: now + 60000 })
  }
  const bucket = buckets.get(key)
  if (route === 'miss') {
    if (miss) bucket.hits++
    return bucket.hits >= 12
  }
  return ++bucket.hits > 90
}
export function post(route, handle) {
  return async (req, res) => {
    commonHeaders(res)
    const error = (status,message) => json(res,status,{error: message})
    if (req.method !== 'POST') {
      res.setHeader('Allow','POST')
      return error(405,'이름을 입력해 다시 조회해 주세요.')
    }
    try {
      if (req.headers.origin !== origin()) return error(403,'대회 사이트에서 다시 시도해 주세요.')
      if (limited(req, route) || limited(req,'miss')) {
        res.setHeader('Retry-After','60')
        return error(429,'조회가 많아요. 1분 후 다시 시도해 주세요.')
      }
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
        return error(415,'요청 형식을 확인해 주세요.')
      let body
      try {
        body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body
        if (Buffer.byteLength(JSON.stringify(body)) > 1024) throw new Error()
      } catch { return error(400, '입력한 내용을 확인해 주세요.') }
      if (typeof body?.name !== 'string' || body.name.length > 80 || !normalize(body.name))
        return error(400,'신청서에 적은 이름을 입력해 주세요.')
      const all = roster()
      const queryHash = all[0].nameHash && nameKey(body.name,env.CBW_SESSION_SECRET)
      const row = all[0].nameHash
        ? all.find(p=>equal(p.nameHash,queryHash))
        : all.find(p=>normalize(p.name)===normalize(body.name))
      if (!row) {
        limited(req,'miss',true)
        return error(404,'등록된 이름을 찾지 못했어요. 신청서에 적은 이름을 확인해 주세요.')
      }
      return handle({ res, row, all, body, error, send: result => json(res,200,result) })
    } catch {
      return error(503,'운영진이 참가 명단 연결을 준비하고 있어요.')
    }
  }
}

export function mac(text,secret=env.CBW_SESSION_SECRET) {
  return createHmac('sha256',secret).update(text).digest('base64url')
}
function equal(a,b) {
  const left = Buffer.from(a), right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left,right)
}
export function validCode(row,code) {
  return typeof code === 'string' && code.trim().length >= 16 &&
    equal(createHash('sha256').update(code.trim()).digest('hex'), row.codeHash)
}

const ttl = 600
const cookieName = () => origin().startsWith('https:') ? '__Host-cbw' : 'cbw'
export function setCookie(res, value='') {
  const secure = origin().startsWith('https:') ? '; Secure' : ''
  res.setHeader('Set-Cookie', cookieName()+'='+value+'; Path=/; Max-Age='+
    (value ? ttl : 0)+'; HttpOnly; SameSite=Lax'+secure)
}
// Only a random state is sent to Discord. The browser cookie contains no names or access tokens.
function stateSignature(state,exp,{nameEnc,...registration}) {
  // The random AES-GCM nonce can change between two reads of the same local
  // roster. nameHash already authenticates the normalized participant name.
  return mac(JSON.stringify([state,exp,registration]))
}
export function begin(res,row) {
  const state = randomBytes(32).toString('base64url')
  const exp = Date.now() + ttl*1000
  const sig = stateSignature(state,exp,row)
  setCookie(res,exp+'.'+sig)
  return state
}
export function resolve(req,state) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(state ?? '')) return
  const prefix = cookieName()+'='
  const value = (req.headers.cookie ?? '').split(/;\s*/).find(k=>k.startsWith(prefix))?.slice(prefix.length)
  if (!/^\d{13}\.[A-Za-z0-9_-]{43}$/.test(value ?? '')) return
  const [expires,sig] = value.split('.')
  if (+expires < Date.now()) return
  return roster().find(row=>equal(stateSignature(state,+expires,row),sig))
}
