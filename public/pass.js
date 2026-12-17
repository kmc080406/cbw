// Public artwork only. The participant's name and registration data never enter this module.
export const clubs = new Map([
  ['GEN', ['Gen.G', '#e5bd72', 408]],
  ['BLG', ['Bilibili Gaming', '#40cafa', 583]],
  ['DK', ['Dplus KIA', '#72efdb', 563]],
  ['IG', ['Invictus Gaming', '#e2e7f0', 354]],
  ['T1', ['T1', '#ef173c', 590]],
  ['HLE', ['Hanwha Life Esports', '#ff832e', 552]],
  ['LYON', ['LYON', '#cfad7d', 418]]
])

export const positions = new Map([
  ['탑', ['TOP', 'M1 1H31L25 7H7V25L1 31Z M11 11H21V21H11Z M7 31L11 27H27V11L31 7V31Z']],
  ['정글', ['JUNGLE', 'M1 6L10 15L6 0L15 11L18 19L16 32L10 21L6 17Z M16 8L24 0L20 15L31 6L26 17L22 21L18 30L20 18Z']],
  ['미드', ['MID', 'M1 1H24L20 5H5V20L1 24Z M8 31L12 27H27V12L31 8V31Z M1 27L27 1H32V5L5 31H1Z']],
  ['원딜', ['BOT', 'M31 31H1L7 25H25V7L31 1Z M11 11H21V21H11Z M25 1L21 5H5V21L1 25V1Z']],
  ['서포터', ['SUPPORT', 'M0 8H10L15 14L10 21L10 15L5 14Z M32 8H22L17 14L22 21V15L27 14Z M10 3H22L16 11Z M16 15L20 22L16 31L12 22Z']],
  ['코치', ['COACH']], ['해설', ['CASTER']], ['선수', ['PLAYER']]
])

function loadArt(src) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('카드용 이미지를 불러오지 못했어요.'))
    image.src = src
  })
}

export async function makePass({team, fullName, nickname, role, position, color}) {
  const cast = role === '해설'
  const club = cast ? ['Cheongbuk Worlds', '#c6dfff', 334] : clubs.get(team)
  if (!club) throw new Error('팀 정보를 확인해 주세요.')
  const title = !cast && fullName === club[0] ? fullName : club[0]
  const alias = /^[a-z0-9_.-]{1,20}$/i.test(nickname || '') ? nickname : ''
  const job = role === '선수' && positions.has(position) ? position : role
  const [english, mark] = positions.get(job) || []
  if (!english) throw new Error('역할 정보를 확인해 주세요.')
  const accent = /^#?[a-f0-9]{6}$/i.test(color || '') ? '#' + color.replace('#','') : club[1]
  const [wordmark, logo] = await Promise.all([
    loadArt('/cbw.svg'),
    cast ? null : loadArt('/teams/' + team + '.png'),
    document.fonts?.load('800 160px Stage'), document.fonts?.load('600 36px Stage')
  ])
  const canvas = document.createElement('canvas')
  const w = 1080, h = 1350
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('이 브라우저에서 카드를 만들 수 없어요.')
  ctx.imageSmoothingQuality = 'high'
  const ink = '#0a0a0b', paper = '#f6f5f0', muted = '#bcbcb8'
  const margin = 72, right = w - margin, center = w / 2
  const rect = (x,y,width,height,fill) => {
    ctx.fillStyle = fill
    ctx.fillRect(x,y,width,height)
  }
  const rule = y => rect(margin,y,w-2*margin,2,'#434344')
  const microphone = (x,y,size) => {
    ctx.save()
    ctx.translate(x-size/2, y-size/2)
    ctx.scale(size/100,size/100)
    ctx.fillStyle = paper
    ctx.fill(new Path2D('M30 23a20 20 0 0 1 40 0v20a20 20 0 0 1-40 0Z'))
    ctx.lineWidth = 8
    ctx.strokeStyle = paper
    ctx.stroke(new Path2D('M15 39v5a35 35 0 0 0 70 0v-5M50 79V94M27 94h46'))
    ctx.restore()
  }
  const label = (value, x, y, px, weight, fill, maxWidth, align='center', track=0) => {
    ctx.save()
    ctx.font = weight + ' ' + px + 'px Stage, Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif'
    ctx.fillStyle = fill
    ctx.textBaseline = 'alphabetic'
    const chars = [...value]
    const lengths = chars.map(a => ctx.measureText(a).width)
    const width = lengths.reduce((n,j) => n+j+track, -track)
    const {actualBoundingBoxAscent:a,actualBoundingBoxDescent:b} = ctx.measureText(value)
    const factor = Math.min(1, maxWidth/width)
    ctx.translate(x,y)
    ctx.scale(factor, factor)
    let dx = align === 'center' ? -width/2 : align === 'left' ? 0 : -width
    chars.forEach((g,i) => {ctx.fillText(g,dx,(a-b)/2); dx+=lengths[i]+track})
    ctx.restore()
    return width*factor
  }
  rect(0,0,w,h,ink)
  ctx.drawImage(wordmark,margin,72,210,47.5)
  label('2026',307,97,47,800,paper,145,'left',-1)
  label('LEAGUE OF LEGENDS',right,97,29,600,muted,480,'right',3.4)
  rule(173)
  rect(margin,171,126,6,accent)

  if (cast) microphone(center,489,club[2])
  else {
    const size = club[2]
    ctx.drawImage(logo,center-size/2,489-size/2,size,size)
  }
  label(title.toUpperCase(),center,804,37,600,muted,860,'center',5.2)
  label(alias || (cast ? 'CAST' : english),center,991,266,800,paper,w-2*margin,'center',-5)

  rule(1164)
  if (mark) {
    ctx.save()
    ctx.translate(margin,1220)
    ctx.scale(1.6,1.6)
    ctx.fillStyle = accent
    ctx.fill(new Path2D(mark))
    ctx.restore()
  } else rect(margin,1226,8,40,accent)
  label(english,margin+(mark?73:28),1246,43,800,paper,358,'left',1.3)
  label('청북고 e스포츠 대회',right,1246,32,600,muted,500,'right')
  return new Promise((resolve,reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('이미지 저장에 실패했어요.')), 'image/png')
  })
}
