# CBW 2026 · 청북고 e스포츠 대회

참가자가 설문에 적은 이름을 입력하면 소속 팀과 포지션, 대회 닉네임이 표시됩니다. 팀원 보기에는 선수와 배정된 코치가 함께 표시됩니다. 해설은 참가 역할을 확인할 수 있습니다.

## 운영 흐름

1. 기본 조회에서는 실명을 반환하지 않습니다. 참가자용 링크로 접속한 경우에만 팀원 보기에서 같은 팀의 실명을 함께 표시합니다. 해당 링크와 등록된 이름을 아는 사람은 조회할 수 있으므로 참가자에게만 공유하세요. 이름, 디스코드 사용자명, 개인 코드를 주소나 브라우저 저장소에 기록하지 않습니다.
2. 디스코드 참여 시 Discord가 인증한 계정을 신청 정보와 대조합니다. 계정 ID가 우선이며, ID가 없으면 등록한 사용자명을 확인합니다. 표시 이름은 인증 수단으로 사용하지 않습니다.
3. 봇이 참가자를 대회 서버에 추가합니다. 선수와 코치는 서버 별명에 대회 닉네임만 표시하고, 참가자에게는 직책과 소속 팀 역할을 부여합니다. 기존 팀이 다르면 자동 변경을 중단합니다. 운영진 역할은 자동 배정 대상에서 제외합니다.

## 개발

Node.js 24에서 `npm test`로 가상 명단과 모의 Discord 응답을 검사합니다. 추가 패키지 설치는 필요 없습니다.

로컬에서는 `.env.example`을 `.env.local`로 복사하고 `CBW_ROSTER_PATH`에 **저장소 밖**에 있는 명단 파일 경로를 지정합니다. `npm run dev`를 실행하고 `http://127.0.0.1:4376`에서 확인합니다. 명단은 아래와 같은 JSON 배열입니다.

```json
[
  {"name":"Example Player","role":"선수","team":"GEN","position":"탑","nickname":"Kiin","discordUsername":"example_player"},
  {"name":"Example Coach","role":"코치","team":"HLE","nickname":"Homme","discordUsername":"example_coach"},
  {"name":"Example Caster","role":"해설","discordUsername":"example_caster"}
]
```

## 배포

Vercel의 Node.js Functions는 `api/`에서 실행되고, 정적 자산은 `public/`에서 제공됩니다. 공개 저장소에 실제 참가 명단, 계정 정보, 개인 참가 코드, 비밀값을 커밋하지 마세요.

| 서버 환경변수 | 용도 |
| --- | --- |
| `CBW_ORIGIN` | 최종 HTTPS 주소. 경로와 끝 슬래시 제외 |
| `CBW_SESSION_SECRET` | 무작위 32바이트 이상으로 생성한 비밀값 |
| `CBW_ROSTER_ACCESS` | 무작위 24바이트를 소문자 16진수로 표현한 48자 공유 키. 참가자용 링크는 사이트 주소 뒤에 `#`과 이 키를 붙여 생성 |
| `CBW_ROSTER_JSON` | `lib/roster.js`의 `protect(rows, secret)`로 변환한 명단 배열의 JSON 문자열. 배포한 비밀값과 같은 키로 생성 |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` | 이 대회 전용 Discord 앱의 인증 정보 |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | 개인 코드가 필요한 참가자의 계정 귀속을 검증할 때 사용 |

계정 확인이 어려운 참가자에게는 개별 발급한 무작위 코드의 SHA-256 해시를 `codeHash`로 등록할 수 있습니다. 저장소 연결을 마쳐야 코드 방식이 활성화됩니다. 새 사용자명을 확인한 경우 해당 참가자의 정보를 수정하고 보호된 명단을 다시 배포합니다.

Discord 개발자 포털의 리디렉션 주소는 `CBW_ORIGIN` 뒤에 `/api/discord/callback`을 붙입니다. 봇에는 초대 만들기, 별명 관리, 역할 관리 권한만 부여하고 봇 역할을 운영진 아래, 팀 및 참가자 역할 위로 배치합니다. `identify`와 `guilds.join` 범위를 사용합니다. 실제 참가 계정으로 역할, 별명, 비공개 채널을 확인한 뒤 링크를 배포하세요.

운영 중에는 호스팅 측에서도 반복 조회를 제한하세요. 대회 종료 직후 명단 원본과 사본, 참가 코드, 배포 환경변수, Redis의 대회용 `cbw:{2026}:` 키를 삭제하고 사용하지 않는 배포를 종료하세요.

## 출처

팀 로고는 [LoL Esports 월즈 참가 팀](https://lolesports.com/en-US/tournament/115660540725177488/overview)에서 가져왔습니다. 화면 글꼴은 [Pretendard](https://github.com/orioncactus/pretendard)를 일부 문자로 줄여 이름을 변경한 버전입니다. [SIL OFL 1.1](public/OFL.txt)이 적용됩니다. 이 사이트는 학교 대회용이며 Riot Games 또는 참가 프로팀이 운영하는 사이트가 아닙니다.
