"use client"

// ============================================================================
// (2026-11-30) 입점(판매자) 링크 — 일반 쇼핑몰의 「입점 문의 · 판매자 센터」처럼 쇼핑몰 아래쪽·지도에서 바로
//   /seller/apply(입점 신청) · /admin-login(판매자 로그인)은 보안상 iframe 안에서 안 열림(frame-ancestors 'none')
//   → 항상 새 창(target=_blank). 앱(Capacitor) 안 iframe 에서는 시스템 브라우저로 열림
// ============================================================================

import { ExternalLink, Store } from "lucide-react"
import { useL } from "@/i18n/client"
import { inPartnerApp, postToApp } from "@/lib/app-bridge"

export const SELLER_APPLY_PATH = "/seller/apply"
export const SELLER_LOGIN_PATH = "/admin-login"

/** 새 창 링크 — 같은 사이트 주소라도 iframe 밖(최상위 창)에서 열리도록 */
//   (2026-12-01) 판매자 앱 안에서 「판매자 로그인」 → 앱 로그인 창(알림 받을 기기 등록까지 앱이 함)
export function PartnerLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  const onClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (href === SELLER_LOGIN_PATH && inPartnerApp() && postToApp({ type: "gyeol-partner-login" })) e.preventDefault()
  }
  return (
    <a href={href} target="_blank" rel="noopener" className={className} onClick={onClick}>
      {children}
    </a>
  )
}

/** 지도·안내용 작은 상자 — "미용실·옷가게 사장님이신가요? 입점 신청 / 판매자 로그인" */
export function PartnerCta({ kind = "all", className = "" }: { kind?: "all" | "salon" | "shop"; className?: string }) {
  const { L } = useL()
  const who = kind === "salon" ? L("미용실 원장님이신가요?", "Own a salon?") : kind === "shop" ? L("옷가게 사장님이신가요?", "Own a clothing shop?") : L("미용실·옷가게 사장님이신가요?", "Own a salon or shop?")
  return (
    <div className={`rounded-md border bg-amber-50/60 p-3 text-sm ${className}`}>
      <p className="flex items-center gap-2 font-medium"><Store className="h-4 w-4" /> {who}</p>
      <p className="mt-1 text-xs text-muted-foreground">{L("입점하면 손님이 지도에서 매장을 찾고, 내 스타일·옷을 3D로 입어 본 뒤 예약·구매해요.", "List your place so customers can find it on the map, try your styles and clothes in 3D, then book or buy.")}</p>
      <div className="mt-2 flex flex-wrap gap-3 text-sm">
        <PartnerLink href={SELLER_APPLY_PATH} className="inline-flex items-center gap-1 font-medium underline">
          {L("입점 신청", "Become a partner")} <ExternalLink className="h-3.5 w-3.5" />
        </PartnerLink>
        <PartnerLink href={SELLER_LOGIN_PATH} className="inline-flex items-center gap-1 text-muted-foreground underline">
          {L("판매자 로그인", "Partner sign-in")} <ExternalLink className="h-3.5 w-3.5" />
        </PartnerLink>
      </div>
    </div>
  )
}
