// Frozen caption line-balance weights (trained offline; generator archived in .harvest/colab-suite/).
export const CAPTION_STYLE_MODEL = {
  "balanceWeight": 8,
  "familyWeights": {
    "cjk": 8,
    "thai": 8,
    "arabicIndic": 8,
    "spaced": 4
  },
  "familyTargets": {
    "inflected": true,
    "arabicIndic": true,
    "seAsian": true,
    "cjk": true,
    "english": true
  }
} as const
