"use client"

// ============================================================================
// (2026-12-02) 대표 사진 — 폰 사진첩·카메라에서 골라 바로 올리기 (미용실·옷가게 관리 화면)
//   · 고르면 긴 변 1600px JPEG 로 줄여서(폰 사진 5~10MB → 수백 KB) /api/assets/upload 로 R2 에 올림
//   · 폴더: {입점사 앞머리}{kind}-covers  (앞머리는 /api/admin/me 의 folderPrefix — 서버가 그 폴더만 허용)
//   · 올린 주소가 입력칸에 채워짐 · 주소를 직접 붙여 넣어도 됨(예전 방식)
// ============================================================================

import { useEffect, useRef, useState } from "react"
import { useL } from "@/i18n/client"

const MAX_SIDE = 1600

async function shrink(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
    const canvas = document.createElement("canvas")
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext("2d")
    if (!ctx) return file
    ctx.drawImage(bmp, 0, 0, w, h)
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.85))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" })
  } catch {
    return file
  }
}

export function CoverPhotoField({
  value,
  onChange,
  kind,
  inputClassName,
}: {
  value: string
  onChange: (url: string) => void
  kind: "salon" | "shop"
  inputClassName?: string
}) {
  const { L } = useL()
  const [prefix, setPrefix] = useState<string | null>(null)
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetch("/api/admin/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((x) => setPrefix(x && x.success && typeof x.folderPrefix === "string" ? x.folderPrefix : "p-"))
      .catch(() => setPrefix("p-"))
  }, [])

  async function upload(file: File | undefined) {
    if (!file || prefix === null) return
    setBusy(true)
    setStatus(L("올리는 중…", "Uploading…"))
    try {
      const small = await shrink(file)
      const fd = new FormData()
      fd.append("file", small)
      fd.append("kind", "image")
      fd.append("folder", `${prefix}${kind}-covers`)
      const r = await fetch("/api/assets/upload", { method: "POST", body: fd })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.success) throw new Error(d.error ?? L("올리지 못했어요", "Upload failed"))
      onChange(String(d.url))
      setStatus(L("올렸어요 — 아래 「저장」을 눌러야 반영돼요", "Uploaded — tap Save below to apply"))
    } catch (e) {
      setStatus(e instanceof Error ? e.message : L("올리지 못했어요", "Upload failed"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="block text-sm">
      <span>{L("대표 사진", "Cover photo")}</span>
      <p className="text-xs text-muted-foreground">
        {kind === "salon"
          ? L("손님이 지도에서 미용실을 눌렀을 때 맨 위에 보이는 사진이에요(매장 외관·내부 등).", "Shown at the top when customers open your salon on the map (storefront, interior…).")
          : L("손님이 지도에서 매장을 눌렀을 때 맨 위에 보이는 사진이에요(매장 외관·내부 등).", "Shown at the top when customers open your shop on the map (storefront, interior…).")}
      </p>
      {value && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={value} alt="" className="mt-2 aspect-video w-full max-w-sm rounded-md border object-cover" />
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={busy || prefix === null}
          className="rounded-md border border-neutral-800 px-3 py-2 text-sm font-medium disabled:opacity-50"
        >
          {value ? L("사진 바꾸기", "Change photo") : L("사진 선택", "Choose photo")}
        </button>
        {value && (
          <button type="button" onClick={() => { onChange(""); setStatus("") }} className="rounded-md border px-3 py-2 text-sm text-muted-foreground">
            {L("사진 빼기", "Remove")}
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = "" }}
        />
        {status && <span className="text-xs text-muted-foreground">{status}</span>}
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-muted-foreground">{L("사진 주소 직접 넣기", "Paste a photo URL instead")}</summary>
        <input className={inputClassName} value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://…" />
      </details>
    </div>
  )
}
