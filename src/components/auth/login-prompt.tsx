"use client"

// ============================================================================
// (2026-11-28) 로그인 창 — 예약하기·구매하기·내 계정을 눌렀는데 로그인이 안 돼 있으면 뜸
//   const requireLogin = useRequireLogin()
//   requireLogin(() => openBooking())   // 로그인돼 있으면 바로, 아니면 로그인 창 → 로그인 끝나면 이어서
// 앱 안: Apple(iOS 앱이 직접 · 안드로이드 앱은 브라우저 창) + 구글·카카오
// 앱 밖(브라우저): Apple·구글·카카오 팝업 로그인 (2026-11-30 Apple 웹 추가 — 서버에 APPLE_SERVICES_ID 필요)
// (2026-12-26) 파트너(점주) 앱 안: 간편로그인·회원가입 없음 — 「점주 로그인」과 「입점 신청」만
//   점주로 로그인하면 앱이 쇼핑용 토큰을 넘겨줘서(gyeol-auth) 맵·쇼핑몰도 같이 로그인됨
// ============================================================================

import { useEffect, useState } from "react"
import { ChevronRight } from "lucide-react"
import Link from "next/link"
import { create } from "zustand"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useL } from "@/i18n/use-l"
import { inNativeApp, inPartnerApp, listenForAppHello } from "@/lib/app-bridge"
import { PartnerLink, SELLER_APPLY_PATH } from "@/components/partner/partner-links"
import { useCustomer, wireCustomerBridge } from "@/store/customer"
import { CONSENT_ITEMS, type ConsentId, savePendingConsent, takePendingConsent } from "@/lib/consent"
import { POLICIES } from "@/lib/policy-text"
import { PolicyBody } from "@/components/policies/policy-body"

const EMPTY = Object.fromEntries(CONSENT_ITEMS.map((i) => [i.id, false])) as Record<ConsentId, boolean>

interface PromptState {
  open: boolean
  reason: string | null
  then: (() => void) | null
  show: (reason: string | null, then: (() => void) | null) => void
  close: () => void
}

export const useLoginPrompt = create<PromptState>()((set) => ({
  open: false,
  reason: null,
  then: null,
  show: (reason, then) => set({ open: true, reason, then }),
  close: () => set({ open: false, then: null, reason: null }),
}))

export function useRequireLogin() {
  const me = useCustomer((s) => s.me)
  const show = useLoginPrompt((s) => s.show)
  return (then?: () => void, reason?: string) => {
    if (me?.kind === "member") { then?.(); return }
    // (2026-12-01) 이미 로그인했는데 로그인 창이 또 뜨던 것 — 지도(iframe)가 새로 열리면 앱에게 토큰을 받아
    //   /me 를 확인하는 동안(잠깐) me 가 비어 있음 → 그 사이에 누르면 로그인 창이 떴음
    //   → 확인이 끝날 때까지(최대 5초) 기다렸다가 그래도 로그인 안 돼 있을 때만 창을 띄움
    const settled = (s: ReturnType<typeof useCustomer.getState>) => s.ready && !(s.token && !s.me)
    const decide = () => {
      if (useCustomer.getState().me?.kind === "member") then?.()
      else show(reason ?? null, then ?? null)
    }
    if (settled(useCustomer.getState())) { decide(); return }
    let done = false
    const finish = () => { if (done) return; done = true; off(); clearTimeout(timer); decide() }
    const off = useCustomer.subscribe((s) => { if (settled(s)) finish() })
    const timer = setTimeout(finish, 5000)
  }
}

export function LoginPrompt() {
  const { L, lang } = useL()
  const { open, reason, then, close } = useLoginPrompt()
  const me = useCustomer((s) => s.me)
  const loggingIn = useCustomer((s) => s.loggingIn)
  const error = useCustomer((s) => s.error)
  const login = useCustomer((s) => s.login)
  const api = useCustomer((s) => s.api)

  const [checks, setChecks] = useState(EMPTY)
  const [viewing, setViewing] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const allOn = CONSENT_ITEMS.every((i) => checks[i.id])
  const requiredOk = CONSENT_ITEMS.every((i) => !i.required || checks[i.id])

  // 켜진 로그인 방식 (구글·카카오는 Cloudflare 값을 넣어야 보임)
  const [prov, setProv] = useState({ apple: true, appleWeb: false, google: false, kakao: false })
  useEffect(() => {
    if (!open) return
    let alive = true
    api<{ providers: typeof prov }>("/api/customer/config").then((r) => { if (alive && r.ok && r.data.providers) setProv({ ...r.data.providers, appleWeb: !!r.data.providers.appleWeb, apple: true }) })
    return () => { alive = false }
  }, [open, api])

  // (2026-11-30) 처음엔 로그인 화면(버튼만) → 아래 「회원가입」 → 약관 동의 화면
  //   로그인 화면에서 가입 안 된 계정이면 서버가 계정을 만들지 않고 not_registered → 회원가입 화면으로
  const [picked, setPicked] = useState<"login" | "signup">("login")
  const view = error === "not_registered" ? "signup" : picked
  const setView = (v: "login" | "signup") => {
    setPicked(v)
    if (error === "not_registered") useCustomer.setState({ error: null })
  }
  const closeAll = () => { setPicked("login"); setTried(false); close() }

  const startLogin = (p: "apple" | "google" | "kakao") => {
    if (view === "login") { login(p, "login"); return }
    setTried(true)
    if (!requiredOk) return
    savePendingConsent(checks)
    login(p, "signup")
  }

  useEffect(() => {
    const off1 = listenForAppHello()
    const off2 = wireCustomerBridge()
    return () => { off1(); off2() }
  }, [])

  // 로그인이 끝나면 창을 닫고 누르려던 동작을 이어서
  // 로그인 끝 → 체크해 둔 동의를 서버에 기록
  useEffect(() => {
    if (me?.kind !== "member") return
    const p = takePendingConsent()
    if (p) void api("/api/customer/consents", { method: "POST", body: JSON.stringify({ ...p, lang }) })
  }, [me, api, lang])

  useEffect(() => {
    if (open && me?.kind === "member") {
      const t = then
      close()
      t?.()
    }
  }, [open, me, then, close])

  const native = typeof window !== "undefined" && inNativeApp()
  const showApple = native || prov.appleWeb

  // (2026-12-26) 파트너 앱 — 간편로그인 대신 점주 로그인만
  //   앱은 gyeol-login 을 받으면 점주 로그인 화면을 열고, 끝나면 gyeol-auth 로 토큰을 돌려줌 (provider 값은 쓰지 않음)
  //   점주 로그인 화면을 그냥 닫으면 앱이 답을 안 줄 수 있어 버튼은 잠그지 않음 (다시 누를 수 있게)
  if (typeof window !== "undefined" && inPartnerApp()) {
    return (
      <Dialog open={open} onOpenChange={(o) => { if (!o) closeAll() }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{L("점주 로그인", "Partner sign-in")}</DialogTitle>
            <DialogDescription>
              {L("점주 계정으로 로그인하면 지도와 쇼핑몰도 함께 이용할 수 있어요.", "Sign in with your partner account to use the map and shop too.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Button className="h-11 w-full" onClick={() => login("apple", "login")}>
              {L("점주 로그인", "Partner sign-in")}
            </Button>
            {error && error !== "cancelled" && (
              <p className="text-sm text-destructive">{/\s/.test(error) ? error : L("로그인하지 못했어요. 다시 시도해 주세요.", "Couldn't sign in. Please try again.")}</p>
            )}
            <p className="pt-1 text-center text-xs text-muted-foreground">
              {L("아직 점주 계정이 없으신가요?", "No partner account yet?")}{" "}
              <PartnerLink href={SELLER_APPLY_PATH} className="font-medium text-foreground underline">
                {L("입점 신청", "Become a partner")}
              </PartnerLink>
            </p>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <>
    <Dialog open={open} onOpenChange={(o) => { if (!o) closeAll() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{view === "login" ? L("로그인", "Sign in") : L("회원가입", "Sign up")}</DialogTitle>
          <DialogDescription>
            {view === "signup" && error === "not_registered"
              ? L("가입된 계정이 없어요. 약관에 동의하고 가입해 주세요.", "No account yet. Please accept the terms to sign up.")
              : view === "signup"
                ? L("약관에 동의하고 쓰실 계정을 골라 주세요.", "Accept the terms and choose an account to sign up with.")
                : reason ?? L("예약·구매 내역을 기기를 바꿔도 이어서 볼 수 있어요.", "Keep your bookings and orders across devices.")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {view === "signup" && (
            <>
              {/* 약관 동의 — 모두 동의 + 항목별 [필수]/[선택] + ">" 전문 보기 */}
              <div className="rounded-md border">
                <label className="flex cursor-pointer items-start gap-2 border-b p-3">
                  <input type="checkbox" className="mt-0.5 size-4 accent-black" checked={allOn}
                    onChange={(e) => setChecks(Object.fromEntries(CONSENT_ITEMS.map((i) => [i.id, e.target.checked])) as Record<ConsentId, boolean>)} />
                  <span>
                    <span className="block text-sm font-semibold">{L("모두 동의합니다", "Agree to all")}</span>
                    <span className="block text-xs text-muted-foreground">
                      {L("필수 및 선택(혜택 알림) 항목에 모두 동의합니다. 선택 항목은 동의하지 않아도 이용할 수 있어요.", "Includes required and optional (offers) items. You can use the service without the optional ones.")}
                    </span>
                  </span>
                </label>
                <ul className="space-y-1 p-2">
                  {CONSENT_ITEMS.map((it) => (
                    <li key={it.id} className="flex items-center gap-2 px-1">
                      <label className="flex flex-1 cursor-pointer items-center gap-2 py-1 text-sm">
                        <input type="checkbox" className="size-4 accent-black" checked={checks[it.id]}
                          onChange={(e) => setChecks({ ...checks, [it.id]: e.target.checked })} />
                        <span>
                          <span className={it.required ? "text-foreground" : "text-muted-foreground"}>
                            [{it.required ? L("필수", "Required") : L("선택", "Optional")}]
                          </span>{" "}
                          {L(...it.label)}
                        </span>
                      </label>
                      {it.doc && (
                        <button type="button" aria-label={L("내용 보기", "View")} className="p-1 text-muted-foreground"
                          onClick={() => setViewing(it.doc!)}>
                          <ChevronRight className="size-4" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
              {tried && !requiredOk && (
                <p className="text-xs text-destructive">{L("필수 항목에 모두 동의해 주세요.", "Please accept all required items.")}</p>
              )}
            </>
          )}
          {showApple && (
            <Button className="h-11 w-full bg-black text-white hover:bg-black/90" disabled={loggingIn} onClick={() => startLogin("apple")}>
              <span aria-hidden className="mr-2 text-lg leading-none"></span>
              {loggingIn ? L("진행 중…", "Working…") : view === "login" ? L("Apple로 로그인", "Sign in with Apple") : L("동의하고 Apple로 가입", "Agree and sign up with Apple")}
            </Button>
          )}
          {prov.google && (
            <Button variant="outline" className="h-11 w-full" disabled={loggingIn} onClick={() => startLogin("google")}>
              <span aria-hidden className="mr-2 font-bold text-[#4285F4]">G</span>
              {view === "login" ? L("Google로 로그인", "Sign in with Google") : L("동의하고 Google로 가입", "Agree and sign up with Google")}
            </Button>
          )}
          {prov.kakao && (
            <Button className="h-11 w-full bg-[#FEE500] text-black/85 hover:bg-[#FEE500]/90" disabled={loggingIn} onClick={() => startLogin("kakao")}>
              <span aria-hidden className="mr-2">💬</span>
              {view === "login" ? L("카카오로 로그인", "Sign in with Kakao") : L("동의하고 카카오로 가입", "Agree and sign up with Kakao")}
            </Button>
          )}
          {!showApple && !prov.google && !prov.kakao && (
            <p className="text-sm text-muted-foreground">{L("지금은 로그인을 준비하고 있어요. 잠시 뒤 다시 시도해 주세요.", "Sign-in is being set up. Please try again later.")}</p>
          )}
          {error === "popup-blocked" && (
            <p className="text-sm text-destructive">{L("로그인 창이 막혔어요. 브라우저에서 팝업을 허용한 뒤 다시 눌러 주세요.", "The sign-in window was blocked. Allow pop-ups and try again.")}</p>
          )}
          {error && error !== "cancelled" && error !== "popup-blocked" && error !== "not_registered" && (
            <p className="text-sm text-destructive">
              {L("로그인하지 못했어요. 다시 시도해 주세요.", "Couldn't sign in. Please try again.")}
              {/* (2026-11-30) 원인 코드 — 설정 문제를 찾을 때 씀 */}
              {/^failed_|^exchange_|^no_id_token/.test(error) && <span className="mt-1 block font-mono text-[10px] text-muted-foreground">{error}</span>}
            </p>
          )}
          {/* (2026-11-30) 로그인 ↔ 회원가입 전환 — 작은 링크 */}
          <p className="pt-1 text-center text-xs text-muted-foreground">
            {view === "login" ? (
              <>
                {L("처음이신가요?", "New here?")}{" "}
                <button type="button" className="font-medium text-foreground underline" onClick={() => { setView("signup"); setTried(false) }}>
                  {L("회원가입", "Sign up")}
                </button>
              </>
            ) : (
              <>
                {L("이미 가입하셨나요?", "Already have an account?")}{" "}
                <button type="button" className="font-medium text-foreground underline" onClick={() => setView("login")}>
                  {L("로그인", "Sign in")}
                </button>
              </>
            )}
          </p>
          <p className="text-center text-xs text-muted-foreground">
            <Link className="underline" href="/policies/privacy">{L("개인정보처리방침", "Privacy Policy")}</Link>
          </p>
        </div>
      </DialogContent>
    </Dialog>
    <Dialog open={!!viewing} onOpenChange={(o) => { if (!o) setViewing(null) }}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{viewing ? L(...POLICIES[viewing].title) : ""}</DialogTitle>
          <DialogDescription className="sr-only">{L("약관 내용", "Terms text")}</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex-1 overflow-y-auto px-1">{viewing && <PolicyBody doc={viewing} compact />}</div>
        <Button variant="outline" onClick={() => setViewing(null)}>{L("확인", "OK")}</Button>
      </DialogContent>
    </Dialog>
    </>
  )
}
