import { commonHeaders, origin } from '../../lib/roster.js'

// Old approval windows should return to the new entry flow without processing credentials.
export default function callback(req,res) {
  commonHeaders(res)
  if (req.method !== 'GET') {
    res.setHeader('Allow','GET')
    res.statusCode = 405
    return res.end()
  }
  const secure = origin().startsWith('https:')
  res.setHeader('Set-Cookie', (secure?'__Host-':'')+'cbw=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'+(secure?'; Secure':''))
  res.statusCode = 303
  res.setHeader('Location','/')
  res.end()
}
