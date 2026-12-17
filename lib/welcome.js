import { clubs, positions } from '../public/pass.js'

export const arrivalChannel = '1583149946037866607'
export const tournamentSite = 'https://cbw-2026.vercel.app'
const scheduleChannel = '1583103618771583129'

// Only tournament aliases and public assignments belong in the arrival feed.
export function welcomeMessage({ role, team, position, nickname }, guild, nonce) {
  const label = positions.get(role === '선수' ? position : role)[0]
  const club = clubs.get(team)
  const alias = role !== '해설' && nickname
  const title = alias ? `${alias}님, 환영합니다!` :
    role === '해설' ? '중계진의 합류를 환영합니다!' : '코치님, 환영합니다!'
  const greeting = role === '해설' ? '해설준비 채널에서 일정을 확인하고, 경기 당일 해설 부스에서 만나요.' :
    role === '코치' ? '팀 채팅에서 선수들과 첫인사를 나눠 주세요.' :
    `${team} 팀 채팅에서 팀원들과 첫인사를 나눠 주세요.`
  return {
    nonce, enforce_nonce: true,
    flags: 4096, // SUPPRESS_NOTIFICATIONS
    allowed_mentions: { parse: [] },
    embeds: [{
      color: club ? parseInt(club[1].slice(1),16) : 0xa8c5ff,
      author: { name: ['CBW 2026', team, label].filter(Boolean).join('   ·   ') },
      title,
      description: greeting + `\n[경기 일정 보기](https://discord.com/channels/${guild}/${scheduleChannel})`,
      thumbnail: { url: tournamentSite + (club ? `/teams/${team}.png` : '/cbw.png') }
    }]
  }
}
