<template>
  <div class="audio-row">
    <h3 id="wt-video-audio-title" class="ui-subtitle">{{ title }}</h3>
    <UiButton
      size="sm"
      :variant="primary ? 'primary' : 'default'"
      :disabled="disabled"
      aria-describedby="wt-video-state wt-video-disclosure"
      data-test="wt-video-audio-action"
      @click="emit('activate')"
      >{{ label }}</UiButton
    >
  </div>
</template>

<script setup lang="ts">
import UiButton from './ui/UiButton.vue'
defineProps<{ title: string; label: string; disabled: boolean; primary?: boolean }>()
const emit = defineEmits<{ activate: [] }>()
</script>

<style scoped>
.audio-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
}
.audio-row :deep(.ui-button) {
  max-width: 100%;
  height: auto;
  min-height: var(--gcn-control-sm);
  white-space: normal;
}
</style>
