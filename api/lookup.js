import { randomBytes, timingSafeEqual } from 'node:crypto'
import { details, mac, origin, post, revealName } from '../lib/roster.js'

const ttl = 600
const previewSecret = randomBytes(32)

function lookupKey(site) {
  const { CBW_SESSION_SECRET: secret, NODE_ENV, VERCEL, VERCEL_ENV } = process.env
  if (secret?.length >= 32) return secret
  if (['127.0.0.1','localhost'].includes(site.hostname) && NODE_ENV !== 'production' && !VERCEL && !VERCEL_ENV)
    return previewSecret
}

// One opaque cookie per lookup subject keeps different tabs independent.
// This proves continuity between requests, not the participant's identity.
function lookupSession(row) {
  const site = new URL(origin())
  const key = lookupKey(site)
  if (!key) return null
  const secure = site.protocol === 'https:'
  const subject = JSON.stringify([site.origin,row.nameHash ?? row.name,row.team ?? null])
  const suffix = mac('lookup:slot:'+subject,key).slice(0,22)
  const name = (secure?'__Secure-':'')+'cbw-lookup-'+suffix
  const sign = expiry=>mac('lookup:grant:'+expiry+':'+subject,key)
  return {
    issue(res) {
      const expires = Date.now()+ttl*1000
      res.setHeader('Set-Cookie',name+'='+expires+'.'+sign(expires)+
        '; Path=/api/lookup; Max-Age='+ttl+'; HttpOnly; SameSite=Strict'+(secure?'; Secure':''))
    },
    valid(header='') {
      const prefix = name+'='
      const token = header.split(/;\s*/).find(v=>v.startsWith(prefix))?.slice(prefix.length)
      if (!/^\d{13}\.[a-zA-Z0-9_-]{43}$/.test(token ?? '')) return false
      const [expires,signature] = token.split('.')
      return Number(expires)>Date.now() && timingSafeEqual(Buffer.from(signature),Buffer.from(sign(expires)))
    }
  }
}

export default function lookup(req,res) {
  return post('lookup', ({send,row,all,body,error})=>{
    const session = lookupSession(row)
    const reveal = body.includeTeam === true
    const card = body.includeCard === true
    if ((reveal || card) && !session?.valid(req.headers.cookie)) return error(403,'이름을 다시 조회해 주세요.')
    // Only return the registered spelling of the requested participant for a pass.
    if (card) {
      const realName = revealName(row)
      if (!realName) return error(409,'등록된 이름을 확인할 수 없어요. 운영진에게 문의해 주세요.')
      return send({realName})
    }
    const result = details(row,all,reveal)
    if (!reveal) session?.issue(res)
    return send(result)
  })(req,res)
}
