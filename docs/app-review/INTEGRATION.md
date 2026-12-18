# 연결 작업 (이 레포에 소스가 없는 파일)

이 레포에는 `/salons` 페이지와 `/api/salons/*`, 업로드 라우트가 없어서, 만든 부품을 붙이는 줄만 정리합니다.

## 1. DB
```
npx wrangler d1 execute <DB 이름> --remote --file=migrations/0010_ugc_safety.sql
```

## 2. `/salons` 페이지 (스타일 카드)
```tsx
import { UgcMenu, useBlockedSalons, visibleStyles } from "@/components/salon/ugc-menu"
const { blocked, block } = useBlockedSalons()
const shown = visibleStyles(styles, blocked)        // 기존 styles 대신 shown 으로 그리기
// 카드 오른쪽 위:
<UgcMenu styleId={s.id} salonId={s.salon_id} salonName={s.salon_name} onBlock={block} />
```
지도에 미용실 핀을 그리는 곳도 `blocked.includes(salon.id)` 이면 빼 주세요.

## 3. `/api/salons/styles` (목록) 과 `/api/salons/styles/[id]` (단건)
```ts
import { filterVisibleStyles } from "@/lib/ugc-server"
rows = await filterVisibleStyles(db, rows)          // 단건이면 [row] 로 넣고 비면 404
```
앱(`35-salon-bridge`, `60-salon-book`, `61-agent-link`)은 이 API로 스타일을 받으므로, 숨긴 스타일은 앱에서도 열리지 않습니다.

## 4. 미용실 스타일 업로드 라우트 (`/admin/salons/upload` 가 부르는 API)
```ts
import { checkUpload } from "@/lib/ugc-server"
const bad = await checkUpload(db, storeId, { name, description, tags })
if (bad) return fail(bad, 400)
```

## 5. 관리자 메뉴
플랫폼 운영자 메뉴에 `/admin/reports` 링크 추가. (middleware 의 isPlatformOnlyPath 에 `/admin/reports` 를 넣으면 입점사 계정은 못 엶 — API 도 platform 만 허용)

## 6. 에이전트로 보내는 코드
보내기 직전에 한 줄:
```js
if (!(await window.agentConsent())) return
```
보내는 함수 이름이 `window.sendToAgent` 이면 `js/67-agent-consent.js` 가 자동으로 감쌉니다.

## 7. 약관 (`/policies/terms`, 미용실 가입 시 동의)
아래 문장이 없으면 추가:
> 회사는 불쾌하거나 부적절한 콘텐츠와 이를 게시하거나 다른 이용자를 괴롭히는 이용자를 용납하지 않습니다. 신고된 콘텐츠는 24시간 이내에 검토하여 삭제하며, 위반한 이용자는 경고·이용 정지·계정 해지할 수 있습니다.
> We have zero tolerance for objectionable content or abusive users. Reported content is reviewed within 24 hours and removed, and violating users may be warned, suspended or terminated.

## 8. test1 상품
관리자 화면에서 "test1(for Woman)" 삭제.

## 9. (2026-12-18) 로그인 신고 · 의상 신고 — 적용됨
- DB: `migrations/0019_ugc_reports_login.sql` 실행 (0010 다음)
- `/api/reports`: 쇼핑몰에 로그인한 회원만 신고 가능(토큰 필수). 대상 `salon_style` · `salon` · `product`(의상)
- 숨김 = 그 줄의 `status = 'hidden'` → 지도·메뉴판·앱 API 에서 함께 사라짐. 정지 = `stores.status = 'suspended'`
- 화면: 지도의 헤어 카드 「⋯」(신고 + 미용실 차단), 옷가게 메뉴판 「⋯」(의상 신고), 상품 페이지 제목 위 「신고」
- 관리자: 왼쪽 메뉴 「신고 처리」(플랫폼 운영자만)
- 남은 일: 백엔드 Worker(`tryon-marketplace`)의 `/api/products` 가 `status = 'hidden'` 상품을 빼는지 확인
