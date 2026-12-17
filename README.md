# 🍽️ 먹장깨기 (foonquer)

> 우리 동네 맛집 정복 앱. 방문을 인증하고, 리뷰를 남기고, 먹깨비와 함께 동네를 정복하세요.

**[foonquer.me](https://foonquer.me)** · 중앙대학교 소프트웨어학부 캡스톤 디자인 3조

![홈 지도, 가게 미리보기, 이번 주 퀘스트](docs/images/home.png)

<sub>이 문서의 화면은 예시 데이터로 찍었습니다. 실제 앱에서는 지도 자리에 카카오 지도가 나옵니다.</sub>

<br>

## 📖 서비스 소개

**먹장깨기**는 직접 다녀온 사람만 별점과 리뷰를 남길 수 있는 동네 맛집 앱입니다. 작성자가 얼마나 믿을 만한지에 따라 별점 반영 비율을 달리하고, 내 기록과 상황에 맞는 가게를 추천합니다. 앱 설치 없이 모바일 브라우저에서 쓰며, 베타 서비스 지역은 **서울특별시**입니다.

<br>

## ✨ 주요 기능

### 신뢰 별점

리뷰마다 작성자의 신뢰 온도만큼 무게를 달리해 별점을 계산합니다. 리뷰 이벤트가 확인된 가게에는 **마패**가 붙습니다.

![신뢰 별점, 맛 기준표, 마패가 붙은 가게](docs/images/restaurant.png)

### 방문 인증

- **현장인증**: 가게에서 위치를 확인하고 10분 뒤 앱 카메라로 음식을 찍습니다.
- **영수증 인증**: 결제한 지 7일 안의 영수증을 찍으면 가게와 날짜를 읽어 확인합니다.

![음식 사진 촬영, 먹깨비 이동, 영수증 촬영](docs/images/visit.png)

### 내 상황으로 추천

"비 오는 날 친구랑 국물"처럼 한 문장을 적으면 조건을 읽어, 그 상황에 맞는 순서로 가게를 보여 주고 이유를 함께 알려 줍니다.

![상황 입력, 추천 결과, 적합도 근거](docs/images/situation.png)

### 맞춤 퀘스트와 모임

매주 월요일 내 기록에 맞춘 퀘스트가 나옵니다. 친구·가족·연인과 모임을 만들어 함께 정복할 수도 있습니다.

![모임 만들기, 모임 공간, 모임 퀘스트](docs/images/crew.png)

### 정복, 랭킹, 먹깨비

인증하고 별점을 남긴 가게는 정복 기록이 됩니다. 구마다 시즌 순위와 칭호(초보 탐방러 → 단골 → 미식가 → 정복자 → 먹짱)가 매겨지고, 모은 먹포인트로 내 캐릭터 먹깨비를 꾸밉니다.

![내 먹깨비, 서울 먹짱 지도, 구 랭킹](docs/images/ranking.png)

<br>

## 🛠 기술 스택

| 구분 | 기술 | 선택 이유 |
| --- | --- | --- |
| **Server** | ![Node.js](https://img.shields.io/badge/Node.js_24-5FA04E?style=for-the-badge&logo=nodedotjs&logoColor=white) ![Express](https://img.shields.io/badge/Express_5-000000?style=for-the-badge&logo=express&logoColor=white) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white) | 팀원 모두 Node.js 경험이 있고, Express 5는 async 에러를 기본으로 처리해 구조가 단순하다 |
| **DB · ORM** | ![MySQL](https://img.shields.io/badge/MySQL_8-4479A1?style=for-the-badge&logo=mysql&logoColor=white) ![Prisma](https://img.shields.io/badge/Prisma_7-2D3748?style=for-the-badge&logo=prisma&logoColor=white) | 랭킹·집계 쿼리가 많아 관계형 DB, 타입 안전한 쿼리와 마이그레이션 관리를 위해 Prisma |
| **Web** | ![React](https://img.shields.io/badge/React_19-61DAFB?style=for-the-badge&logo=react&logoColor=black) ![Vite](https://img.shields.io/badge/Vite_PWA-646CFF?style=for-the-badge&logo=vite&logoColor=white) ![Kakao](https://img.shields.io/badge/Kakao_Map_SDK-FFCD00?style=for-the-badge&logo=kakao&logoColor=black) | 앱 설치 없이 모바일 웹으로 카메라·위치를 쓰기 위해 PWA, 지도는 카카오맵 |
| **외부 API** | ![공공데이터](https://img.shields.io/badge/공공데이터_상가(상권)정보-0B4EA2?style=for-the-badge) ![Kakao](https://img.shields.io/badge/Kakao_Local_API-FFCD00?style=for-the-badge&logo=kakao&logoColor=black) ![Naver](https://img.shields.io/badge/CLOVA_OCR-03C75A?style=for-the-badge&logo=naver&logoColor=white) ![Gemini](https://img.shields.io/badge/Gemini_API-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white) | 가게 기본 정보(소상공인시장진흥공단, 저장 가능), 상세 화면 전화번호·카카오맵 링크(카카오는 실시간 표시만), 영수증 인식(영수증 특화 모델), 상황 추천 문장 읽기·음식 사진 확인·리뷰 분석(무료 티어) |
| **Infra** | ![GCP](https://img.shields.io/badge/GCP_Compute_Engine·Cloud_Storage-4285F4?style=for-the-badge&logo=googlecloud&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white) ![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?style=for-the-badge&logo=githubactions&logoColor=white) ![Vercel](https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white) | 서버는 GCP Compute Engine에 Docker로, 웹은 Vercel로 배포. 이미지는 Cloud Storage |
| **Tooling** | ![pnpm](https://img.shields.io/badge/pnpm_10.12.1-F69220?style=for-the-badge&logo=pnpm&logoColor=white) ![ESLint](https://img.shields.io/badge/ESLint-4B32C3?style=for-the-badge&logo=eslint&logoColor=white) ![Prettier](https://img.shields.io/badge/Prettier-F7B93E?style=for-the-badge&logo=prettier&logoColor=black) ![Vitest](https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white) | 모노레포(pnpm workspace), 커밋 전 husky + lint-staged로 자동 검사 |

<br>

## 📁 프로젝트 구조

```
foonquer/
├── server/     # API 서버 (Express + Prisma + MySQL)
├── web/        # 모바일 웹 (React + Vite, PWA)
├── docs/       # 개발·배포·협업 문서
├── deploy/     # 운영 https 설정 (Caddy)
└── scripts/    # 배포, DB 백업 스크립트
```

<br>

## 🚀 로컬에서 실행하기

Node.js 24.14.0, pnpm 10.12.1, Docker가 필요합니다.

```bash
git clone https://github.com/foonquer/foonquer.git
cd foonquer
pnpm install

# MySQL (3307 포트)
docker run -d --name foonquer-mysql -p 3307:3306 -e MYSQL_ROOT_PASSWORD=password -e MYSQL_DATABASE=foonquer mysql:8.4 --character-set-server=utf8mb4 --collation-server=utf8mb4_0900_ai_ci

# 환경변수
cp server/.env.example server/.env
cp web/.env.example web/.env.local

# 테이블과 기본 데이터
pnpm -C server db:migrate
pnpm -C server db:seed

# 실행 (터미널 두 개)
pnpm -C server dev    # http://localhost:3000/api/v1/health
pnpm -C web dev       # http://localhost:5173
```

로그인, 지도, 가게 목록은 외부 API 키를 넣어야 동작합니다. 키 목록은 [개발 가이드](docs/DEVELOPMENT.md#3-환경변수)에 있습니다.

<br>

## 📚 문서

| 문서 | 내용 |
| --- | --- |
| [개발 가이드](docs/DEVELOPMENT.md) | 프로젝트 구조, 명령어, DB, 환경변수, API 공통 규칙, 테스트 |
| [배포](docs/DEPLOYMENT.md) | 서버·웹 배포, 운영 환경, DB 백업 |
| [협업 규칙](docs/CONVENTION.md) | 브랜치·커밋·이슈 규칙, 코드 스타일 |

<br>

## 👥 팀원

| <img src="https://github.com/an-junhyung.png" width="120" /> | <img src="https://github.com/identicons/foonquer.png" width="120" /> | <img src="https://github.com/sooowii.png" width="120" /> |
| :---: | :---: | :---: |
| [안준형](https://github.com/an-junhyung) | 이지현 | [정수영](https://github.com/sooowii) |
| 회원가입·로그인, 프로필·내 동네, 지도 탐색, 맛집 검색·추천, 음식점 상세, 설정·계정 | 정복 현황·랭킹, 먹깨비 성장·꾸미기, 먹포인트·상점, 알림·고객지원 | 방문 인증, 별점·리뷰, 나만의 맛집 리스트, 다른 이용자 프로필·신고·차단 |

> 역할 구분 없이 셋 다 서버와 화면을 함께 개발하고, 담당은 API(기능) 단위로 나눈다.
