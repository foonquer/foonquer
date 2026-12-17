# 협업 규칙

## Git Flow

```
main ← develop ← feat/#이슈번호/작업명
```

- **main**: 발표·제출용 안정 버전
- **develop**: 개발 통합 브랜치. **develop에 push되면 서버와 웹이 배포된다** ([DEPLOYMENT.md](DEPLOYMENT.md))
- **feat / fix / refactor**: 이슈 하나당 브랜치 하나. develop에서 따서 PR로 develop에 합친다
- **develop에 직접 push하지 않는다.** GitHub Free 플랜이라 브랜치 보호를 강제할 수 없어서 팀 약속으로 지킨다

## 작업 흐름

1. 이슈 만들기: `[Feat] 리뷰 작성 API`
2. develop 최신화 후 브랜치 만들기
   ```bash
   git switch develop && git pull
   git switch -c feat/#12/review-create
   ```
3. 작업 → 커밋 → push → **develop으로 PR** (본문에 `close #12`를 쓰면 merge될 때 이슈가 닫힌다)
4. merge한 뒤 작업 브랜치는 삭제한다

## Gitmoji 설치 (한 번만)

```bash
npm i -g gitmoji-cli
```

커밋은 `gitmoji -c`로 이모지를 고르거나, 아래 표대로 직접 쓴다.

## 커밋 메시지

- 형식: `이모지 타입: 설명 (#이슈번호)`
- 예시: `✨ Feat: 리뷰 작성 API (#12)`

| 이모지 | 타입 | 의미 |
| :---: | --- | --- |
| 🎉 | Init | 프로젝트 초기 세팅 |
| ✨ | Feat | 새 기능 |
| 🔨 | Modify | 기존 기능·코드 수정 |
| 🐛 | Fix | 버그 수정 |
| 💄 | Design | UI·CSS 변경 |
| ✏️ | Typing Error | 오타 수정 |
| 🚚 | Mod | 폴더·파일 이름 변경, 이동 |
| 💡 | Add | 이미지 등 파일 추가 |
| 🔥 | Del | 파일 삭제 |
| ♻️ | Refactor | 리팩터링 |
| 🗃️ | DB | 스키마·마이그레이션 변경 |
| 🔧 | Chore | 설정·패키지 변경 |
| 📝 | Docs | 문서 수정 |

## 브랜치 이름

- 형식: `타입/#이슈번호/작업명` (작업명은 camelCase 또는 kebab-case)
- 타입: `init`, `feat`, `modify`, `fix`, `refactor`, `docs`
- 예시: `feat/#12/review-create`, `fix/#20/login-token`

## 이슈 제목

- 형식: `[태그] 작업 요약`
- 태그: `Init`, `Feat`, `Modify`, `Fix`, `Refactor`, `Docs`
- 예시: `[Feat] 리뷰 작성 API`, `[Fix] 로그인 토큰 만료 처리`

## 코드 스타일

- 변수·함수는 **camelCase** (`handleDelete`), 클래스·타입은 **PascalCase** (`AppError`), 상수 객체는 PascalCase (`ReviewError`).
- 파일 이름은 **kebab-case + 역할** (`review.router.ts`, `app-error.ts`).
- 포맷은 Prettier(작은따옴표, 끝 쉼표, 한 줄 100자)가 정한다. 커밋할 때 husky + lint-staged가 바뀐 `.ts`·`.tsx` 파일에 ESLint와 Prettier를 자동으로 돌린다.
- 줄바꿈은 LF로 고정(`.gitattributes`). Windows에서도 따로 설정할 것이 없다.
