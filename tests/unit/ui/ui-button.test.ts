import { enableAutoUnmount, mount, type VueWrapper } from '@vue/test-utils'
import { importSfc, required } from './sfc'

const UiButton = await importSfc(() => import('../../../src/components/ui/UiButton.vue'))

enableAutoUnmount(afterEach)

function render(options: { disabled?: boolean; onClick?: () => void } = {}): VueWrapper {
  return mount(required(UiButton), {
    props: { disabled: options.disabled },
    attrs: { onClick: options.onClick },
    slots: { default: '保存' },
  })
}

function keyboardClick(wrapper: VueWrapper): void {
  wrapper.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
}

function mouseClick(wrapper: VueWrapper): void {
  wrapper.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
}

describe.skipIf(!UiButton)('UiButton', () => {
  describe('按钮', () => {
    it('默认 type 为 button，表单里不会误提交；插槽为按钮文字', () => {
      const wrapper = render()
      expect(wrapper.element.tagName).toBe('BUTTON')
      expect(wrapper.attributes('type')).toBe('button')
      expect(wrapper.text()).toBe('保存')
    })

    it('type、样式、尺寸、图标按钮', () => {
      const wrapper = mount(required(UiButton), {
        props: { type: 'submit', variant: 'primary', size: 'sm', icon: true },
      })
      expect(wrapper.attributes('type')).toBe('submit')
      expect(wrapper.classes()).toEqual(
        expect.arrayContaining(['ui-button', 'ui-button-primary', 'ui-button-sm', 'ui-button-icon']),
      )
      expect(render().classes()).toEqual(expect.arrayContaining(['ui-button-default', 'ui-button-md']))
      expect(render().classes()).not.toContain('ui-button-icon')
    })

    it('aria-label、title、data-test、class 落在原生 button 上', () => {
      const wrapper = mount(required(UiButton), {
        attrs: { 'aria-label': '删除 Code', title: '删除', 'data-test': 'remove', class: 'extra' },
        slots: { default: '删除' },
      })
      expect(wrapper.attributes()).toMatchObject({ 'aria-label': '删除 Code', title: '删除', 'data-test': 'remove' })
      expect(wrapper.classes()).toContain('extra')
    })

    it('点击处理在点击事件内同步执行（权限请求须在用户手势内发起）', () => {
      const onClick = vi.fn()
      const wrapper = render({ onClick })
      mouseClick(wrapper)
      expect(onClick).toHaveBeenCalledTimes(1)
      keyboardClick(wrapper)
      expect(onClick).toHaveBeenCalledTimes(2)
    })

    it('禁用时为原生 disabled，点击不触发', async () => {
      const onClick = vi.fn()
      const wrapper = render({ disabled: true, onClick })
      expect((wrapper.element as HTMLButtonElement).disabled).toBe(true)
      await wrapper.trigger('click')
      expect(onClick).not.toHaveBeenCalled()
    })

    it('移除 DOM 水波纹节点，仅保留纯文字/插槽与 CSS GPU 按压态', () => {
      const wrapper = render()
      expect(wrapper.find('.ui-ripple').exists()).toBe(false)
      expect(wrapper.find('.ui-ripple-wave').exists()).toBe(false)
      expect(wrapper.text()).toBe('保存')
    })
  })

  describe('链接', () => {
    function renderLink(): VueWrapper {
      return mount(required(UiButton), {
        props: { href: 'https://github.com/vuejs/core', variant: 'invisible', icon: true },
        attrs: { target: '_blank', rel: 'noreferrer', 'aria-label': 'Sample text' },
      })
    }

    it('给出 href 时渲染为链接：外观同按钮，target、rel 等落在 a 上，没有 type 与 disabled', () => {
      const wrapper = renderLink()
      expect(wrapper.element.tagName).toBe('A')
      expect(wrapper.attributes()).toMatchObject({
        href: 'https://github.com/vuejs/core',
        target: '_blank',
        rel: 'noreferrer',
        'aria-label': 'Sample text',
      })
      expect(wrapper.attributes('type')).toBeUndefined()
      expect(wrapper.attributes('disabled')).toBeUndefined()
      expect(wrapper.classes()).toEqual(expect.arrayContaining(['ui-button', 'ui-button-invisible', 'ui-button-icon']))
      expect(wrapper.find('.ui-ripple').exists()).toBe(false)
    })
  })
})
