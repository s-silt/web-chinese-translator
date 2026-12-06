import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script'
import { currentInputFrameTopUrl } from '../translation/input-frame'
import { startInputFrameTranslation } from '../translation/input-frame-controller'

export default defineUnlistedScript({
  exclude: ['firefox'],
  main() {
    if (currentInputFrameTopUrl() !== undefined) void startInputFrameTranslation()
  },
})
