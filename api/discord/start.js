import { begin, needsCode, origin, post, ready, validCode } from '../../lib/roster.js'

export default post('start', ({ res, row, body, error, send }) => {
  if (!ready(row)) return error(503,'운영진이 디스코드 연결을 준비하고 있어요.')
  if (needsCode(row) && !validCode(row,body.code)) return error(403,'개인 참가 코드를 확인해 주세요.')
  const url = new URL('https://discord.com/oauth2/authorize')
  url.search = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID,
    response_type: 'code',
    scope: 'identify guilds.join',
    redirect_uri: origin()+'/api/discord/callback',
    state: begin(res,row),
    prompt: 'consent'
  })
  return send({ url: url.href })
})
