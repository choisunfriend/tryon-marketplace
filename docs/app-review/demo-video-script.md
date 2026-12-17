# 데모 영상 대본 (실기기 화면 녹화, 영문 자막 권장)

iPhone 설정 → 제어 센터 → 화면 기록으로 녹화. 심사에 제출한 빌드로 찍습니다. 약 2–3분.
올릴 곳: 로그인 없이 볼 수 있고 만료되지 않는 링크(예: YouTube "일부 공개", Vimeo 공개).

| # | 화면 동작 | 자막 (영문) |
|---|---|---|
| 1 | 앱 실행 → 스타일 목록을 끝까지 스크롤 | Template catalog: the app has 6 built-in hairstyles. No objectionable or intimate templates exist. The test clothing item "test1" has been removed. |
| 2 | 옷 입어 보기 → 몸 남/여 2가지, 옷 목록 보여주기 | Only two fixed body models and a curated clothing catalog. |
| 3 | 화면 전체를 훑으며 입력창이 없음을 보여주기 | Custom prompt: there is no text prompt input anywhere in the app. Users cannot request image generation by text. |
| 4 | 4장 촬영 → 사진 업로드에 얼굴 없는 이미지(풍경/물건) 선택 → 실패 메시지 화면 | Uploaded image: a photo without a detectable face is blocked. This is the message shown to the user. |
| 5 | 정상 사진으로 진행 → 결과(두상 타원 + 헤어) 회전 | Even with a normal photo, the output is only a generic 3D head ellipse with rendered hair. The photo itself is never edited or shown as a generated image. |
| 6 | 미용실 지도 → 스타일 카드 「⋯」 → 이 스타일 신고하기 → 사유 선택 → 신고하기 → "신고가 접수됐어요" | Reporting: from the "⋯" menu on any salon style, choose a reason, submit, and see the confirmation. Reports are reviewed within 24 hours. |
| 7 | 같은 카드 「⋯」 → 이 미용실 차단하기 → 차단 → 그 미용실 카드가 목록에서 사라짐 | Blocking: the blocked salon's styles disappear immediately and stay hidden on this device. |
| 8 | (선택) AI 에이전트 보내기 → 동의 창 → "보내지 않기" | AI agent: the app asks for consent every time. Only one 3D preview image is sent, never the original photo, and nothing is stored on our servers. |
| 9 | (선택) 관리자 웹 /admin/reports 에서 방금 신고 → "삭제+정지" | Moderation console: reported content is removed and the salon can be warned or suspended. |

촬영 전 확인
- test1 상품 삭제 완료, 0010 마이그레이션 실행, /salons 페이지에 「⋯」 메뉴 배포 완료
- 4번에서 실패 메시지가 화면에 충분히 오래 보이는지 (짧으면 화면을 잠시 멈추고 자막)
- 영상 속 인물은 본인 또는 AI 가상 인물
