const SPACE_RE = /\s+/g

/** 以全角标点（含破折号「——」）开头 / 结尾：全角标点两侧不留空白 */
export const FULL_PUNCT_START_RE = /^(?:[，。、；：？！（）《》「」『』“”‘’【】]|——)/
export const FULL_PUNCT_END_RE = /(?:[，。、；：？！（）《》「」『』“”‘’【】]|——)$/

export function isSpaceCode(code: number): boolean {
  if (code <= 0x20) return code === 0x20 || (code >= 0x09 && code <= 0x0d)
  if (code < 0xa0) return false
  return (
    code === 0x00a0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  )
}

function isFullPunctCode(code: number): boolean {
  switch (code) {
    case 0xff0c:
    case 0x3002:
    case 0x3001:
    case 0xff1b:
    case 0xff1a:
    case 0xff1f:
    case 0xff01:
    case 0xff08:
    case 0xff09:
    case 0x300a:
    case 0x300b:
    case 0x300c:
    case 0x300d:
    case 0x300e:
    case 0x300f:
    case 0x201c:
    case 0x201d:
    case 0x2018:
    case 0x2019:
    case 0x3010:
    case 0x3011:
      return true
    default:
      return false
  }
}

export function hasFullPunctStart(text: string): boolean {
  const len = text.length
  if (len === 0) return false
  const c0 = text.charCodeAt(0)
  return isFullPunctCode(c0) || (c0 === 0x2014 && len > 1 && text.charCodeAt(1) === 0x2014)
}

export function hasFullPunctEnd(text: string): boolean {
  const len = text.length
  if (len === 0) return false
  const cLast = text.charCodeAt(len - 1)
  return isFullPunctCode(cLast) || (cLast === 0x2014 && len > 1 && text.charCodeAt(len - 2) === 0x2014)
}

/** 规范化：合并连续空白（含 NBSP）并去掉首尾空白 */
export function normalizeText(raw: string): string {
  const len = raw.length
  if (len === 0) return ''
  let prevSpace = true
  for (let i = 0; i < len; i++) {
    const code = raw.charCodeAt(i)
    if (code === 0x20) {
      if (prevSpace) return raw.replace(SPACE_RE, ' ').trim()
      prevSpace = true
    } else if (code <= 0x20 ? code >= 0x09 && code <= 0x0d : code >= 0xa0 && isSpaceCode(code)) {
      return raw.replace(SPACE_RE, ' ').trim()
    } else {
      prevSpace = false
    }
  }
  return prevSpace ? raw.replace(SPACE_RE, ' ').trim() : raw
}

export function hasLatin(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (((text.charCodeAt(i) | 32) - 97) >>> 0 < 26) return true
  }
  return false
}

export function hasNonSpace(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (!isSpaceCode(text.charCodeAt(i))) return true
  }
  return false
}

export function isSpaceOnly(text: string): boolean {
  return text.length > 0 && !hasNonSpace(text)
}
