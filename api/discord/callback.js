import { commonHeaders, limited, origin, ready, resolve, setCookie } from '../../lib/roster.js'
import { authorize } from '../../lib/discord.js'

export default async function callback(req,res) {
  commonHeaders(res)
  function finish(status) {
    res.statusCode = 303
    res.setHeader('Location','/?join='+status)
    res.end()
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow','GET')
    res.statusCode = 405
    return res.end()
  }
  try {
    const params = new URL(req.url,origin()).searchParams
    const row = resolve(req,params.get('state'))
    if (!row) return finish('expired')
    setCookie(res)
    if (!ready(row) || limited(req,'callback')) return finish('unavailable')
    const code = params.get('code')
    if (params.has('iss') && params.get('iss') !== 'https://discord.com') return finish('error')
    if (params.get('error') === 'access_denied') return finish('cancelled')
    if (params.has('error')) return finish('error')
    if (!code) return finish('grant')
    return finish(await authorize(row,code))
  } catch {
    // Keep response bodies, OAuth tokens, registrations and provider errors out of logs.
    return finish('error')
  }
}
