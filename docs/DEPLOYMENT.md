# 배포

| 부분 | 주소 | 어디 |
| --- | --- | --- |
| 웹 | `https://foonquer.me` | Vercel (`web/`) |
| 서버 | `https://api.foonquer.me` | GCP 프로젝트 `foonquer-prod`, Compute Engine VM(서울 `asia-northeast3`) 하나에 Docker로 app·MySQL·Caddy |
| 사진 | Cloud Storage 공개 버킷(프로필·리뷰), 비공개 버킷(영수증·현장·문의) | 같은 프로젝트 |

웹과 서버가 같은 사이트(`foonquer.me`)라 로그인 유지 쿠키(SameSite=Lax)가 그대로 간다.

## 서버 (Compute Engine)

```
develop push → GitHub Actions(deploy.yml) → Docker 이미지 빌드 → GHCR → gcloud compute ssh (IAP) → VM에서 scripts/deploy-remote.sh
```

1. `server/`·`docker-compose.yml`·`deploy/` 등 서버 관련 파일이 바뀐 커밋이 develop에 올라오면 GitHub Actions가 돈다 (`web/`·`docs/`만 바뀌면 돌지 않는다). Actions 화면에서 직접 돌릴 수도 있다(workflow_dispatch).
2. `server/Dockerfile`로 이미지를 빌드해 `ghcr.io/foonquer/foonquer-server`에 `latest`와 커밋 SHA 태그로 올린다.
3. VM의 22번 포트는 IAP 대역(`35.235.240.0/20`)에만 열고, `gcloud compute ssh --tunnel-through-iap`로 `deploy-remote.sh`를 실행한다.
4. VM에서: 워크플로가 보낸 파일(`docker-compose.yml`·`deploy/`·`scripts/backup-db.sh`)을 `~/foonquer`에 풀기 → Secret Manager로 `.env` 생성 → 이미지 pull → DB 컨테이너를 띄우고 기다림 → `prisma migrate deploy` → seed → 컨테이너 재시작. VM은 저장소를 clone하지 않고, 워크플로가 보낸 이번 커밋의 파일만 쓴다.
5. 끝나면 `https://{API_DOMAIN}/api/v1/health`로 확인한다.

VM 안 컨테이너 (`docker-compose.yml`):

| 컨테이너 | 하는 일 |
| --- | --- |
| `app` | API 서버. 바깥에 포트를 열지 않고 `caddy`가 넘겨 준다 |
| `db` | MySQL 8.4. 데이터는 `mysql_data` 볼륨. 바깥에 열지 않는다 |
| `caddy` | 80·443을 받아 `API_DOMAIN` 인증서를 Let's Encrypt로 자동 발급·갱신하고 `app`으로 넘긴다 (`deploy/Caddyfile`) |

GCP에서 준비할 것:

| 항목 | 내용 |
| --- | --- |
| VM | `foonquer-api`, e2-small, Ubuntu 24.04, 디스크 20GB, 고정 외부 IP, 메타데이터 `enable-guest-attributes=TRUE`(배포 SSH가 VM 호스트 키를 확인한다). 액세스 범위(scope) `cloud-platform`으로 생성(기본 범위로는 Secret Manager를 부를 수 없다), Docker 설치, 배포용 사용자 `deploy`(docker 그룹). SSH 사용자가 암호 없이 `deploy`로 전환할 수 있어야 한다(`gcloud compute ssh` 사용자는 기본으로 된다) |
| 방화벽 | 80·443은 모두에게, 22는 IAP 대역(`35.235.240.0/20`)에만 |
| VM 서비스 계정 | `foonquer-vm`. `roles/secretmanager.secretAccessor`, 사진 두 버킷의 `roles/storage.objectAdmin`과 서명 권한 `roles/iam.serviceAccountTokenCreator`(자기 자신에게, 업로드 signed URL), 백업 버킷의 `roles/storage.objectCreator`·`roles/storage.objectViewer`(복구할 때 읽기) |
| Secret Manager | `foonquer-prod-env` — 운영 `.env` 내용 (아래 표) |
| Cloud Storage | 공개 사진 버킷(`GCS_BUCKET`, 프로필 `profile/{회원 id}/`·리뷰 사진)은 `allUsers` 읽기 허용, 영수증·현장·문의·마패 제보 사진은 공개하지 않는 별도 버킷에 둔다(`GCS_PRIVATE_BUCKET`, `receipt/`·`site/`·`inquiry/`·`mapae/` 폴더). 브라우저에서 signed URL로 바로 올리므로(USER-02, UPLOAD-01) 두 버킷 모두 버킷 CORS에 웹 주소, `PUT`, 요청 헤더 `Content-Type`·`x-goog-content-length-range`·`x-goog-if-generation-match` 허용. DB 백업 버킷은 비공개, 30일 지나면 지우는 수명 주기 |
| 배포용 서비스 계정 | `foonquer-deploy`. GitHub Actions가 VM에 IAP로 SSH할 권한만 준다 (`roles/compute.instanceAdmin.v1`, `roles/iap.tunnelResourceAccessor`, `roles/iam.serviceAccountUser`). 키 파일은 만들지 않고 Workload Identity Federation으로 이 저장소(`foonquer/foonquer`)의 Actions만 이 계정을 쓸 수 있게 한다: 풀 `github`, 공급자 `foonquer`(발급자 `https://token.actions.githubusercontent.com`, 속성 매핑 `google.subject=assertion.sub,attribute.repository=assertion.repository`, 조건 `assertion.repository=='foonquer/foonquer'`), 그리고 `foonquer-deploy`에 연합 주체 `principalSet://iam.googleapis.com/projects/<프로젝트 번호>/locations/global/workloadIdentityPools/github/attribute.repository/foonquer/foonquer`의 `roles/iam.workloadIdentityUser`. VM이 한 대뿐인 프로젝트라 `instanceAdmin.v1`은 프로젝트 단위로 준다(`gcloud compute ssh`가 프로젝트 메타데이터도 읽는다). VM을 늘리면 그 VM으로 좁힌다 |

운영 `.env`(Secret Manager `foonquer-prod-env`)에 넣는 값 — 값은 로컬 `.env`와 같은 뜻이고, 운영에서 다른 것만 적었다:

| 변수 | 운영 값 |
| --- | --- |
| `NODE_ENV` | `production` |
| `API_DOMAIN` | `api.foonquer.me` (caddy 인증서 도메인) |
| `DATABASE_URL` | `mysql://foonquer:<MYSQL_PASSWORD>@db:3306/foonquer` (비밀번호에 `@ : / ? # %` 같은 문자가 있으면 이 자리에는 percent-encode한 값. 지금 값은 16진수라 그대로) |
| `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD` | 각각 임의의 긴 문자열 (db 컨테이너가 처음 뜰 때 계정을 만든다. 나중에 바꾸려면 DB 안에서도 바꿔야 한다) |
| `CORS_ORIGINS` | `https://foonquer.me,https://www.foonquer.me` (www로 들어와도 API를 부를 수 있게) |
| `FRONTEND_URL` | `https://foonquer.me` |
| `API_BASE_URL` | `https://api.foonquer.me` |
| `TRUST_PROXY` | `1` (caddy 한 단계) |
| `COOKIE_SECURE` | `true` |
| `JWT_ACCESS_SECRET` | 32자 이상 임의 문자열 (로컬과 다르게) |
| `KAKAO_REST_API_KEY`, `KAKAO_CLIENT_SECRET` | 카카오 개발자 콘솔 먹짱깨기 앱의 REST API 키와 카카오 로그인 Client Secret. 그 키에 카카오 로그인 리다이렉트 URI `https://api.foonquer.me/api/v1/auth/oauth/kakao/callback` 등록 |
| `KAKAO_LOCAL_API_KEY` | 카카오맵 무료 쿼터가 있는 앱의 REST API 키 `foonquer-server` (먹짱깨기 앱은 카카오맵을 켜면 유료라서) |
| `DATA_GO_KR_SERVICE_KEY` | 공공데이터포털 상가(상권)정보 API 활용신청 후 받은 일반 인증키 (Decoding) |
| `GCS_BUCKET`, `GCS_PRIVATE_BUCKET`, `IMAGE_BASE_URL` | 버킷 이름, `https://storage.googleapis.com/<공개 버킷>` |
| `CLOVA_OCR_URL`, `CLOVA_OCR_SECRET`, `GEMINI_API_KEY` | 각 콘솔 값 (비우면 그 기능만 꺼진다) |

GitHub에는 비밀값을 두지 않는다. 배포 대상(프로젝트·VM·영역·도메인)과 Workload Identity 공급자·배포용 서비스 계정 이름은 비밀이 아니라서 `.github/workflows/deploy.yml`의 `env`에 적어 두었다. 서버 비밀값은 모두 Secret Manager에만 있다.

DNS(Cloudflare > foonquer.me > DNS > Records). Cloudflare 프록시(주황 구름)는 끄고 **DNS only**로 둔다 (Caddy·Vercel이 직접 인증서를 받는다):

| 종류 | 이름 | 값 |
| --- | --- | --- |
| A | `api` | VM 고정 외부 IP (`foonquer-api-ip`) |
| A | `@` | Vercel이 알려 주는 값 (Vercel 프로젝트 > Settings > Domains) |
| CNAME | `www` | Vercel이 알려 주는 값 |

### DB 백업

deploy 사용자 crontab에 넣는다. 예) 매일 새벽 3시 30분(KST)
`30 18 * * * ~/foonquer/scripts/backup-db.sh gs://<백업 버킷> >> ~/backup.log 2>&1`
되살리는 방법은 `scripts/backup-db.sh` 맨 위에 적어 두었다.

## 웹 (Vercel)

`web/`을 Vercel 프로젝트로 연결한다.

- Vercel에서 이 저장소를 가져오고 **Root Directory를 `web`** 으로 지정한다. pnpm 모노레포는 Vercel이 알아서 인식한다. Production Branch는 `develop`.
- 환경변수 `VITE_API_BASE_URL`=`https://api.foonquer.me`, `VITE_KAKAO_MAP_KEY`=카카오맵 무료 쿼터가 있는 앱의 JavaScript 키 `foonquer-web`.
- 도메인 `foonquer.me`(와 `www.foonquer.me`)를 연결한다. 카카오 개발자 콘솔 > 앱 > 플랫폼 키 > 그 JavaScript 키 > JavaScript SDK 도메인에 `https://foonquer.me`·`https://www.foonquer.me`가 있어야 지도가 뜬다.
- `web/vercel.json`이 모든 경로를 `index.html`로 보내서, `/restaurants/1` 같은 주소로 바로 들어와도 화면이 뜬다.

## 배포가 실패했거나 잘못 배포됐을 때

1. GitHub Actions 로그에서 실패한 단계를 먼저 확인한다 (SSH 단계는 VM의 stdout/stderr가 함께 찍힌다).
2. 문제 커밋을 develop에서 되돌린다. 되돌린 커밋이 push되면 이전 코드로 다시 배포된다.
   ```bash
   git revert <문제 커밋>
   git push origin develop
   ```
3. 배포 후 상태 확인: `curl https://<서버 도메인>/api/v1/health`
4. 마이그레이션이 이미 적용된 상태라면 되돌리는 SQL을 새 마이그레이션으로 만든다 (마이그레이션 파일을 지우지 않는다).
