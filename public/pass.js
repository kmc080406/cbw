// Draw one verified participant's name locally. No roster, persistence or remote lookups.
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

export async function makePass({team, fullName, nickname, role, position, color, realName}) {
  const name = typeof realName === 'string' ? realName.normalize('NFC').trim().replace(/\s+/gu,' ') : ''
  if (!name) throw new Error('참가자 이름을 다시 확인해 주세요.')
  const cast = role === '해설'
  const club = cast ? ['CBW 2026', '#a8c5ff', 339] : clubs.get(team)
  if (!club) throw new Error('팀 정보를 확인해 주세요.')
  const title = !cast && fullName === club[0] ? fullName : club[0]
  const alias = /^[a-z0-9_.-]{1,20}$/i.test(nickname || '') ? nickname : ''
  const job = role === '선수' && positions.has(position) ? position : role
  const [english, mark] = positions.get(job) || []
  if (!english) throw new Error('역할 정보를 확인해 주세요.')
  const heading = alias || (cast ? 'CAST' : english)
  const event = '청북고 e스포츠 대회'
  const accent = /^#?[a-f0-9]{6}$/i.test(color || '') ? '#' + color.replace('#','') : club[1]
  const [metal, wordmark, trophy, logo] = await Promise.all([
    loadArt('/metal.webp'), loadArt('/cbw.svg'), loadArt('/cup.svg'),
    cast ? null : loadArt('/teams/' + team + '.png'),
    document.fonts?.load('800 218px Stage', heading + ' 2026 ' + title.toUpperCase() + ' ' + name),
    document.fonts?.load('600 34px Stage', 'LEAGUE OF LEGENDS ' + english + ' ' + event),
    document.fonts?.load('800 72px Hangul', name),
    document.fonts?.load('800 42px Hangul', job),
    document.fonts?.load('600 34px Hangul', event)
  ])
  const canvas = document.createElement('canvas')
  const w = 1080, h = 1350
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('이 브라우저에서 카드를 만들 수 없어요.')
  ctx.imageSmoothingQuality = 'high'
  const fade = (v, ...steps) => {
    steps.forEach(([at, stop]) => v.addColorStop(at, stop))
    return v
  }
  const linear = (x,y,x1,y1,...colors) => fade(ctx.createLinearGradient(x,y,x1,y1), ...colors)
  const rect = (x,y,width,height,fill) => {
    ctx.fillStyle = fill
    ctx.fillRect(x,y,width,height)
  }
  const facet = (points,fill) => {
    ctx.fillStyle = fill
    ctx.beginPath()
    points.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y))
    ctx.closePath()
    ctx.fill()
  }
  const font = (px, weight, track, korean) => {
    const family = korean ? 'Hangul, Stage' : 'Stage, Hangul'
    ctx.font = weight + ' ' + px + 'px ' + family + ', Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif'
    if ('letterSpacing' in ctx) ctx.letterSpacing = track + 'px'
  }
  // Measure and draw the same complete run, including compound glyphs and punctuation.
  const label = (value, x, y, px, weight, fill, maxWidth, align='center', track=0, maxHeight=Infinity, korean=false) => {
    ctx.save()
    font(px,weight,track,korean)
    ctx.fillStyle = fill
    ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
    const text = value.normalize('NFC')
    const {width,actualBoundingBoxAscent:a,actualBoundingBoxDescent:b} = ctx.measureText(text)
    // Advance width spans all fallback fonts, even for a bilingual line.
    const factor = Math.min(1, maxWidth/Math.max(width,1), maxHeight/Math.max(a+b,1))
    ctx.translate(x,y)
    ctx.scale(factor, factor)
    const dx = align === 'center' ? -width/2 : align === 'left' ? 0 : -width
    ctx.fillText(text,dx,(a-b)/2)
    ctx.restore()
    return width*factor
  }
  function nameLines() {
    ctx.save()
    font(50,800,0,true)
    const fits = ctx.measureText(name).width <= 900
    ctx.restore()
    if (fits) return [name]
    const letters = typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter('ko').segment(name), part => part.segment)
      : Array.from(name)
    const middle = Math.floor(letters.length / 2)
    let split = middle
    for (let delta=0; delta<=letters.length/5; delta++) {
      const space = [middle+delta,middle-delta].find(i => letters[i] === ' ')
      if (space !== undefined) { split = space; break }
    }
    return [letters.slice(0,split).join('').trim(),letters.slice(split).join('').trim()]
  }
  // A pair of folded metal edges around a quiet field for the crest.
  const ratio = Math.max(w/metal.width, h/metal.height)
  const mw = metal.width*ratio, mh = metal.height*ratio
  ctx.drawImage(metal,(w-mw)*.73,(h-mh)/2,mw,mh)
  rect(0,0,w,h,linear(0,0,0,h,[0,'#05070bbb'],[.35,'#04070d38'],[.73,'#06080de8'],[1,'#05070bb8']))
  rect(0,0,w,h,fade(ctx.createRadialGradient(540,484,0,540,484,665),[0,accent+'39'],[.5,accent+'19'],[1,accent+'00']))
  const edge = linear(0,686,1080,233,[0,accent+'a6'],[.25,accent+'16'],[.6,accent+'0b'],[1,accent+'b7'])
  facet([[0,581],[w,182],[w,408],[0,807]],edge)
  facet([[0,581],[w,182],[w,185],[0,584]],linear(0,0,w,0,[0,accent],[.62,accent+'00'],[1,'#ffffff91']))
  facet([[0,822],[w,423],[w,426],[0,825]],linear(0,0,w,0,[0,'#ffffff92'],[.36,accent+'00'],[1,accent]))
  // Preserve the CBW SVG's 336 × 76 viewBox.
  ctx.drawImage(wordmark,68,66,210,47.5)
  rect(304,67,2,45,'#ffffff63')
  label('2026',332,90,46,800,'#f9fbff',145,'left',-1)
  label('LEAGUE OF LEGENDS',1012,90,29,600,'#edf0fa',500,'right',3.6)
  rect(68,164,944,1.5,'#ffffff40')
  const size = club[2]
  ctx.save()
  ctx.shadowColor = '#01030bc4'
  ctx.shadowBlur = 46
  ctx.shadowOffsetY = 20
  ctx.drawImage(logo || trophy,540-size/2,490-size/2,size,size)
  ctx.restore()
  const captionWidth = label(title.toUpperCase(),540,778,39,800,'#e7ebf1',730,'center',5)
  const pad = Math.min(141,(912-captionWidth)/2-30)
  rect(540-captionWidth/2-30-pad,776,pad,4,accent)
  rect(540+captionWidth/2+30,776,pad,4,accent)
  const pearl = linear(0,-88,0,93,[0,'#fff'],[.56,'#f7f9ff'],[1,'#bdc5d0'])
  label(heading,540,919,218,800,pearl,938,'center',-3,178)
  const lines = nameLines()
  if (lines.length === 1) {
    label(name,540,1090,72,800,'#f1f3fa',900,'center',name.length<=5?3:0,74,true)
  } else {
    lines.forEach((line,i) => label(line,540,1058+59*i,51,800,'#f1f3fa',900,'center',0,49,true))
  }
  rect(68,1172,944,1.5,'#ffffff55')
  if (mark) {
    ctx.save()
    ctx.translate(68,1226)
    ctx.scale(1.5,1.5)
    ctx.fillStyle = '#f1f5fc'
    ctx.fill(new Path2D(mark))
    ctx.restore()
  } else ctx.drawImage(trophy,68,1224,51,51)
  const roleWidth = label(job,137,1251,42,800,'#fff',145,'left',0,52,true)
  label(english,160+roleWidth,1251,33,600,'#bac1cb',209,'left',2)
  label(event,1012,1251,34,600,'#dee3ed',454,'right',0,42,true)
  return new Promise((resolve,reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('이미지 저장에 실패했어요.')), 'image/png')
  })
}
