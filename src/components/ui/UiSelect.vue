<template>
  <span ref="root" class="ui-select" v-bind="sa().root">
    <button
      :id="tid()"
      ref="trig"
      v-bind="sa().field"
      type="button"
      role="combobox"
      class="ui-field ui-select-trigger"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="lid"
      :aria-activedescendant="open && options[active] ? `${lid}-${active}` : undefined"
      :disabled="disabled"
      @click="open ? hide() : show(selectedIndex, false)"
      @keydown="onKeydown"
      @keyup.space.prevent
      @blur="hide"
    >
      <span class="ui-select-value">
        <span
          v-for="o in options"
          :key="o.value"
          class="ui-select-label ui-select-sizer"
          :lang="o.lang"
          aria-hidden="true"
          >{{ o.label }}</span
        >
        <span class="ui-select-label" :lang="options[selectedIndex]?.lang">{{ options[selectedIndex]?.label }}</span>
      </span>
      <svg class="ui-select-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <path d="M4 6l4 4 4-4" />
      </svg>
    </button>
    <Transition name="ui-select-list">
      <ul
        v-show="open"
        :id="lid"
        ref="list"
        role="listbox"
        class="ui-select-list"
        :class="{ 'is-above': above, 'is-end': alignEnd, 'is-keyboard': keyboard }"
        :style="{ maxHeight }"
        v-bind="resolveListboxLabel(raw, trig, tid())"
        @mousedown.prevent
      >
        <li
          v-for="(o, i) in options"
          :id="`${lid}-${i}`"
          :key="o.value"
          role="option"
          class="ui-select-option"
          :class="{ 'is-active': i === active }"
          :lang="o.lang"
          :aria-selected="o.value === modelValue"
          @pointermove="activate(i, false)"
          @click.prevent="choose(i)"
        >
          <svg class="ui-select-check" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
          <span class="ui-select-label">{{ o.label }}</span>
        </li>
      </ul>
    </Transition>
  </span>
</template>

<script setup lang="ts">
import { ref, useAttrs, useId } from 'vue'
import { splitAttrs } from './attrs'
import type { UiSelectOption } from './types'
import { resolveListboxLabel, useSelectCombobox } from './useListboxPopover'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ modelValue?: string; options: readonly UiSelectOption[]; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const raw = useAttrs()
const sa = () => splitAttrs(raw)
const oid = useId()
// Vue 异步子树也会生成 v-2-0 等数字路径。选项索引不能直接接在原始 useId() 后。
const lid = `select-list-${useId()}`
const tid = () => (typeof raw.id === 'string' ? raw.id : oid)
const root = ref<HTMLElement>()
const trig = ref<HTMLButtonElement>()
const list = ref<HTMLElement>()
const { open, active, keyboard, selectedIndex, above, alignEnd, maxHeight, show, hide, choose, activate, onKeydown } =
  useSelectCombobox({ root, trigger: trig, list, props, onSelect: (v) => emit('update:modelValue', v) })
</script>
