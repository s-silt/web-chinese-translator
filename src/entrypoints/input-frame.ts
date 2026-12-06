import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script'
import { startPageTranslation } from '../translation/controller'
import { currentInputFrameTopUrl } from '../translation/input-frame'

export default defineUnlistedScript({
  exclude: ['firefox'],
  main() {
    if (currentInputFrameTopUrl() !== undefined) void startPageTranslation({ inputOnly: true })
  },
})
