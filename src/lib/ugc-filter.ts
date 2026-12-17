// (2026-12-17) 금칙어 필터 — 앱 가이드라인 1.2
//   서버(업로드 검사 · 목록 응답)와 웹 화면(/salons 카드 숨김)이 같은 목록을 씁니다.
//   우회 대비: 소문자화 → 유니코드 정규화(NFKC) → 숫자/기호 치환(l33t) → 공백·기호 제거 후 비교.
//   목록은 월 1회 점검하고, 신고로 새 표현이 확인되면 바로 추가합니다.

const KO = [
  "섹스", "성관계", "야동", "포르노", "노출", "알몸", "나체", "누드", "가슴노출", "성인",
  "자위", "몸캠", "조건만남", "원나잇", "19금", "에로", "변태", "성기", "음란",
  "씨발", "시발", "ㅅㅂ", "병신", "ㅂㅅ", "개새끼", "좆", "니미", "지랄", "꺼져", "죽어", "자살",
  "마약", "대마", "필로폰", "도박", "토토", "카지노", "불법",
]
const EN = [
  "sex", "porn", "nude", "naked", "nsfw", "xxx", "boob", "tits", "nipple", "genital", "erotic",
  "fetish", "hentai", "onlyfans", "escort", "hooker",
  "fuck", "shit", "bitch", "cunt", "dick", "pussy", "slut", "whore", "nigger", "faggot", "retard",
  "kill yourself", "kys", "suicide", "cocaine", "meth", "heroin", "casino", "betting",
]
// 다른 브랜드 이름을 그대로 쓰는 지식재산 침해성 표기
const IP = ["chanel", "gucci", "louis vuitton", "disney", "marvel", "pokemon"]

export const BLOCKED_TERMS: readonly string[] = [...KO, ...EN, ...IP]

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" }

export function normalize(text: string): string {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[013457@$!]/g, (c) => LEET[c] ?? c)
    .replace(/[\s\p{P}\p{S}_]+/gu, "")
}

const NORMALIZED = BLOCKED_TERMS.map((t) => normalize(t)).filter((t) => t.length >= 2)

/** 금칙어가 들어 있으면 그 단어(정규화된 형태)를, 없으면 null */
export function findBlocked(...texts: Array<string | null | undefined>): string | null {
  const s = normalize(texts.filter(Boolean).join(" "))
  if (!s) return null
  for (const t of NORMALIZED) if (s.includes(t)) return t
  return null
}

export const isClean = (...texts: Array<string | null | undefined>) => findBlocked(...texts) === null

/** 신고가 이만큼 쌓이면(서로 다른 신고자) 운영자 확인 전이라도 바로 숨깁니다 */
export const AUTO_HIDE_REPORTS = 3

export const REPORT_REASONS = ["sexual", "violence", "hate", "ip", "spam", "other"] as const
export type ReportReason = (typeof REPORT_REASONS)[number]
