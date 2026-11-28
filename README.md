# Study 1 AI 대화 연구 플랫폼

ChatGPT형 연구 인터페이스에 Vercel Functions, OpenAI Responses API, Supabase 데이터 저장 구조를 결합한 프로젝트입니다.

## 과제

- **TASK 1:** 사막 생존 과제 소개 → 가상 사전조사의 10개 물품 선택 빈도 순서와 참가자의 선택적 근거 초기 예측 → 근거 없이 공개되는 AI 초기 순위 확인 → 결과를 모르는 AI 협력자와 10분간 대화 → 최종 1~10위 순서만 제출 및 디브리핑
- **TASK 2:** 일상 갈등 초기 입장 선택 → 초기 입장에 반대하는 AI와 최소 10턴 토론 → 최종 판단 이유와 해결 방안 제출

## 참가 흐름과 과제 배정

모든 참가자는 처음 화면(`/`)에서 8자리 참가자 코드를 입력하고 연구 참여에 동의합니다. 이후 코드마다 정해진 **과제 배정**(`participant_codes.task_plan`)에 따라 자동으로 이동합니다.

| 배정 | 흐름 |
|---|---|
| `1-2` (기본값) | 과제 1 → 과제 2 → 사후 설문 |
| `2-1` | 과제 2 → 과제 1 → 사후 설문 |
| `1` | 과제 1 → 사후 설문 |
| `2` | 과제 2 → 사후 설문 |

배정은 관리자 페이지에서 정하며, 참가자가 과제를 하나라도 시작하면 바꿀 수 없습니다. 서버는 배정되지 않은 과제나 순서가 아직 오지 않은 과제를 시작하지 못하게 막습니다.

## 관리자 페이지 (`/admin`)

Vercel 환경변수 `ADMIN_PASSWORD`(12자 이상)로 로그인합니다. 로그인은 8시간 유지되며 브라우저 탭을 닫으면 풀립니다.

- 참가자 코드별 진행 현황(과제별 상태, 시작·완료 시각, 소요 시간, 최근 접속)
- 참가자 상세: 과제 1 순위(초기·AI·최종)와 근거, 과제 2 초기·최종 선택과 해결 방안, 과제별 대화 전문
- 과제 배정 변경(코드별 또는 선택한 여러 코드 한 번에), 참가자 코드 만들기
- 체크박스로 고른 참가자들의 기록을 엑셀(.xlsx) 한 파일로 내려받기: `참가자 요약`, `과제1 순위`, `대화`, `이벤트`, `세션` 시트. 시각은 한국 시간입니다.

엑셀 파일은 브라우저에서 만들며, 이를 위해 SheetJS(`src/vendor/xlsx.mini.min.js`, Apache-2.0)를 외부 CDN 없이 함께 배포합니다.

## 구조

```text
src/                  화면 원본 (task1/, task2/, admin/ 의 page.html·styles.css·app.js, shared/research-api.js, vendor/)
scripts/build.mjs     src/ 를 합쳐 dist/ 를 만드는 빌드 스크립트
dist/                 참가자용 정적 UI (빌드 결과물, 직접 수정하지 않음)
api/                  Vercel Functions
lib/                  OpenAI·Supabase 서버 전용 코드
supabase/migrations/  재현 가능한 데이터베이스 스키마
docs/DEPLOYMENT.md    GitHub·Supabase·Vercel 연결 절차
```

브라우저는 `/api/*`만 호출합니다. `OPENAI_API_KEY`와 Supabase secret key는 Vercel 서버 환경변수에만 저장하며 HTML에는 포함하지 않습니다.

## 화면 수정과 확인

화면은 `src/` 에서 수정하고 `npm run build:dist` 로 `dist/` 를 다시 만드세요. `dist/` 를 직접 고치면 다음 빌드 때 덮어써집니다. 빌드 결과물(`dist/`)도 함께 커밋해야 Vercel에 반영됩니다. Vercel은 빌드 명령 없이 저장소의 `dist/`를 그대로 배포하므로, `package.json`에 `build`라는 이름의 스크립트를 추가하지 마세요(Vercel이 배포 때 자동 실행하고 `public/` 폴더를 찾다가 실패합니다).

```bash
npm run build:dist   # src/ → dist/
npm run check   # dist/ 가 src/ 와 일치하는지, 문법 검사, API·단위 테스트
```

API 테스트(`tests/api.test.js`)는 가짜 Supabase·OpenAI(`tests/helpers/fake-backend.js`)로 실행되므로 환경변수나 네트워크가 필요 없습니다.

## 로컬 UI 확인

`dist/index.html` 또는 `dist/task2.html`을 직접 열거나 정적 서버로 제공하면 자동으로 시뮬레이션 모드가 사용됩니다. 배포 환경에서는 서버 API와 데이터베이스 연결에 실패할 경우 연구 자료 누락을 막기 위해 제출을 완료하지 않습니다.

## 배포

[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)를 따르세요. 필요한 환경변수 이름은 `.env.example`에 있습니다.

## 실제 연구 전 필수 사항

- IRB 승인 문구와 동의·철회·사후설명 화면
- 익명 참가자 ID 발급과 모집정보의 분리 보관
- 조건 무작위 배정 및 조작점검
- 정확한 OpenAI 모델 ID와 프롬프트 버전 고정
- 자료 보존기간, 삭제 절차, 관리자 접근 통제
- 모바일·중복 제출·네트워크 중단 파일럿 테스트
