import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script'
import { startPageTranslation } from '../translation/controller'

export default defineUnlistedScript({
  exclude: ['firefox'],
  main() {
    void startPageTranslation()
  },
})
