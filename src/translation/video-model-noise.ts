// Frozen DOM identifier/noise shape patterns (trained offline; generator archived in .harvest/colab-suite/).
const shapes = [
  /^@[\w.-]+(?:@[\w.-]+)?$/,
  /^@[A-Za-z][\w.-]*$/,
  /^v?\d+(?:\.\d+){1,4}(?:[-.+]?[a-z][\w.-]*)?\/?$/i,
  /^v\d+(?:[.-][a-z\d]+)+$/i,
  /^\d+(?:\.\d+)+[-.a-z]+[\w.-]*\d$/i,
  /^[\da-f]{7,12}$/i,
  /^[\da-f]{13,128}$/i,
  /^(?=[a-f\d]*[a-f])(?=[a-f\d]*\d)[a-f\d]{7,128}$/i,
  /^[a-z\d]+(?:_[a-z\d]+)+(?:\(\))?$/i,
  /^[A-Z][A-Z\d]*(?:_[A-Z\d]+)+$/,
  /^[a-zA-Z_$][\w.$]*\(\)$/,
  /^--[a-z][a-z\d-]+(?:=\S+)?$/i,
  /^\d[\d.,]*\s*[kmgt]i?b$/i,
  /^\d[\d.,]*\s*[km]$/i,
  /^[\w.+-]+\.(?:sha\d+|md5|bz2|xz|gz|zst|whl|zip)$/i,
  /^[\w.-]*\d[\w.-]*\.[a-z\d]{2,8}$/i,
  /^[\w.-]+_[\w.-]+$/,
  /^[a-z\d.-]*\d[a-z\d.-]*-[a-z]?\d+$/i,
]
const weights = [8, 0, 8, 0, 0, 8, 8, 0, 0, -8, -8, 0, 8, 8, 0, 0, 0, 0]

export function isModelNoise(text: string): boolean {
  const value = text.trim()
  if (value.length > 160) return false
  let score = 0
  for (let i = 0; i < shapes.length; i++) {
    if (shapes[i]!.test(value)) score += weights[i]!
  }
  return score >= 1
}
