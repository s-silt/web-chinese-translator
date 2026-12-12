<template>
  <div class="popup-engine" :data-github-dictionary="githubPage ? '' : undefined">
    <span class="engine-tag engine-tag-dict">{{ t('wtEngineDict') }}</span>
    <div class="popup-engine-body">
      <div class="popup-engine-row">
        <span class="popup-engine-name">{{ githubPage ? t('wtGithubDictionary') : t('wtDictionary') }}</span>
        <span class="popup-row-end">
          <UiBadge v-if="githubPage" :tone="githubTone" dot :live="false" data-github-status v-bind="githubStateTest">
            {{ t(PAGE_STATE_MESSAGE[githubState]) }}
          </UiBadge>
          <UiBadge v-else :tone="dictEnabled ? 'success' : 'neutral'" dot>
            {{ dictEnabled ? t('wtDictOn') : t('wtDictOff') }}
          </UiBadge>
          <UiButton
            v-if="githubPage && githubState === 'not-ready'"
            size="sm"
            data-github-action="reload"
            @click="emit('reload')"
            >{{ t('reload') }}</UiButton
          >
          <UiButton
            v-else-if="githubPage && githubState === 'unauthorized'"
            variant="primary"
            size="sm"
            data-github-action="authorize"
            @click="emit('authorize')"
          >
            {{ t('authorize') }}
          </UiButton>
          <slot />
        </span>
      </div>
      <p class="ui-hint">{{ t('wtOfflineHint') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import type { UiBadgeTone } from '../../components/ui/types'
import { useI18n } from '../../components/ui-preferences'
import { PAGE_STATE_MESSAGE, type PageState } from './usePopup'

const props = defineProps<{ githubState: PageState; githubPage: boolean; dictEnabled: boolean }>()
const emit = defineEmits<{ authorize: []; reload: [] }>()
const { t } = useI18n()
// Preserve the original selector for states where the user can grant access or reload.
const githubNeedsAction = computed(() => props.githubState === 'unauthorized' || props.githubState === 'not-ready')

const githubStateTest = computed(() => (githubNeedsAction.value ? { 'data-test': 'state' } : {}))

const githubTone = computed<UiBadgeTone>(() => {
  switch (props.githubState) {
    case 'translated':
      return 'success'
    case 'not-ready':
      return 'attention'
    case 'unauthorized':
      return 'danger'
    default:
      return 'neutral'
  }
})
</script>

<style scoped>
.popup-engine {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 8px 10px;
  align-items: start;
}

.engine-tag {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  font-size: 11px;
  font-weight: 600;
  line-height: 20px;
  white-space: nowrap;
  border-radius: 999px;
}

.engine-tag-dict {
  color: var(--gcn-engine-dict-fg);
  background: var(--gcn-engine-dict-bg);
}

.popup-engine-body {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.popup-engine-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: var(--gcn-control-sm);
}

.popup-engine-name {
  flex: 1 1 8em;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.popup-row-end {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  max-width: 100%;
  gap: 8px;
}
</style>
