# CBW 2026 · 청북고 e스포츠 대회

참가자가 설문에 적은 이름을 입력하면 소속 팀과 포지션, 대회 닉네임이 표시됩니다. 팀원 보기에는 선수와 배정된 코치가 함께 표시됩니다. 해설은 참가 역할을 확인할 수 있습니다.

## 운영 흐름

1. 일반 주소에서 설문에 등록된 이름으로 조회한 뒤 팀원 보기를 누르면 같은 팀의 닉네임과 실명이 표시됩니다. 이름을 아는 사람은 누구든 조회할 수 있으므로 링크는 참가자에게만 공유하세요. 조회 확인용 쿠키에는 실명이 들어가지 않으며, 주소나 브라우저 저장소에 이름과 계정 정보를 기록하지 않습니다.
2. 디스코드 참여를 누르면 Discord에서 본인 계정으로 승인합니다. 등록된 계정 ID가 있으면 ID를, 없으면 등록된 사용자명을 대조합니다. 둘 다 없는 경우에는 처음 승인한 계정에 참가 정보를 연결합니다. 이 경우 다른 사람이 참가자의 이름으로 먼저 연결할 수 있으므로 링크는 참가자에게만 전달하세요.
3. 봇이 참가자를 대회 서버에 추가합니다. 선수와 코치는 서버 별명에 대회 닉네임만 표시하고, 참가자에게는 직책과 소속 팀 역할을 부여합니다. 기존 팀이 다르면 자동 변경을 중단합니다. 운영진 역할은 자동 배정 대상에서 제외합니다.
4. 사이트에서 역할이 새로 배정되면 입장알림 채널에 환영 카드가 올라옵니다. 선수·코치 카드는 팀과 대회 닉네임을 사용하고 해설 카드는 해설준비와 해설 부스를 안내합니다. 카드 전송에 실패해도 입장은 유지됩니다. 이미 역할이 있는 참가자가 다시 연결하면 카드를 중복 전송하지 않습니다.

## 개발

Node.js 24에서 `npm ci` 후 `npm test`로 가상 명단과 모의 Discord 응답을 검사합니다.

로컬에서는 `.env.example`을 `.env.local`로 복사하고 `CBW_ROSTER_PATH`에 **저장소 밖**에 있는 명단 파일 경로를 지정합니다. `npm run dev`를 실행하고 `http://127.0.0.1:4376`에서 확인합니다. 명단은 아래와 같은 JSON 배열입니다.

```json
[
  {"name":"Example Player","role":"선수","team":"GEN","position":"탑","nickname":"Kiin","discordUsername":"example_player"},
  {"name":"Example Coach","role":"코치","team":"HLE","nickname":"Homme","discordUsername":"example_coach"},
  {"name":"Example Caster","role":"해설","discordUsername":"example_caster"}
]
```

## 배포

Vercel의 Node.js Functions는 `api/`에서 실행되고, 정적 자산은 `public/`에서 제공됩니다. 공개 저장소에 실제 참가 명단, 계정 정보, 비밀값을 커밋하지 마세요.

| 서버 환경변수 | 용도 |
| --- | --- |
| `CBW_ORIGIN` | 최종 HTTPS 주소. 경로와 끝 슬래시 제외 |
| `CBW_SESSION_SECRET` | 무작위 32바이트 이상으로 생성한 비밀값 |
| `CBW_ROSTER_JSON` | `lib/roster.js`의 `protect(rows, secret)`로 변환한 명단 배열의 JSON 문자열. 배포한 비밀값과 같은 키로 생성 |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` | 이 대회 전용 Discord 앱의 인증 정보 |
| `BLOB_READ_WRITE_TOKEN` | 비공개 Vercel Blob 저장소에서 참가 정보와 계정의 일대일 연결을 확인하는 데 사용 |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Blob을 사용하지 않는 환경에서만 쓰는 대체 저장소 |

계정 ID와 사용자명이 모두 없는 참가자는 저장소가 연결된 경우에만 참여할 수 있습니다. 저장소는 한 사람과 한 계정의 연결을 유지하며 같은 조합만 다시 연결할 수 있습니다. 두 식별자를 각각 비밀 키로 해시한 값만 기록합니다. 운영 중 저장소 또는 비밀 키를 변경하면 기존 계정 연결을 다시 확인해야 합니다.

Discord 개발자 포털의 리디렉션 주소는 `CBW_ORIGIN` 뒤에 `/api/discord/callback`을 붙입니다. 봇에는 초대 만들기, 별명 관리, 역할 관리 권한만 부여하고 봇 역할을 운영진 아래, 팀 및 참가자 역할 위로 배치합니다. `identify`와 `guilds.join` 범위를 사용합니다. 실제 참가 계정으로 역할, 별명, 비공개 채널을 확인한 뒤 링크를 배포하세요.

입장안내와 입장알림은 참가자에게 읽기 전용입니다. 입장알림에서만 봇의 메시지 보내기와 링크 첨부를 허용합니다. 채널을 다시 만들면 `lib/welcome.js`의 알림·일정 채널과 `public/app.js`의 입장안내·팀별 채널 주소를 확인하세요. 환영 카드는 CBW 공식 주소의 Vercel 프로덕션에서만 전송됩니다.

`CBW_VERIFY_DISCORD=1`을 빌드 환경에 설정하면 배포 전에 봇과 역할 권한, 앱 인증, 계정 연결 저장소를 점검합니다. 이때 테스트 인증을 즉시 취소하며 저장소에는 검사 후 지울 임시 파일만 씁니다. 실제 참가자의 역할과 별명은 바꾸지 않습니다.

운영 중에는 호스팅 측에서도 반복 조회를 제한하세요. 대회 종료 직후 명단 원본과 사본, 배포 환경변수, 비공개 Blob의 `cbw/2026/bindings.json` 또는 Redis의 대회용 `cbw:{2026}:` 키를 삭제하고 사용하지 않는 배포를 종료하세요.

## 출처

팀 로고는 [LoL Esports 월즈 참가 팀](https://lolesports.com/en-US/tournament/115660540725177488/overview)에서 가져왔습니다. 화면 글꼴은 [Pretendard](https://github.com/orioncactus/pretendard)를 일부 문자로 줄여 이름을 변경한 버전입니다. [SIL OFL 1.1](public/OFL.txt)이 적용됩니다. 이 사이트는 학교 대회용이며 Riot Games 또는 참가 프로팀이 운영하는 사이트가 아닙니다.
