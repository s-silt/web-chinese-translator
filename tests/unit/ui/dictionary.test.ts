import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { mount, flushPromises } from '@vue/test-utils'
import DictionarySection from '../../../src/entrypoints/options/DictionarySection.vue'
import { DEFAULT_TRANSLATION_CONFIG, type TranslationConfig } from '../../../src/translation/config'
import { customDictionariesItem } from '../../../src/translation/custom-dictionaries'
import { BUILTIN_DICTIONARY_META, DICTIONARY_CATEGORIES } from '../../../src/translation/dictionaries/index'
import { useToasts } from '../../../src/components/toast'

const CONFIG: TranslationConfig = {
  ...DEFAULT_TRANSLATION_CONFIG,
  baseUrl: 'https://api.example.com/v1',
  model: 'm',
}

function replies(map: Record<string, (m: Record<string, unknown>) => unknown>): void {
  vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation(async (message: unknown) => {
    const m = message as Record<string, unknown>
    const handler = map[m.type as string]
    return handler !== undefined ? handler(m) : { ok: false, error: 'x' }
  })
}

beforeEach(async () => {
  fakeBrowser.reset()
  document.body.textContent = ''
  await customDictionariesItem.setValue([])
  vi.spyOn(fakeBrowser.permissions, 'contains').mockImplementation(async () => false)
})

const INSTALLED = BUILTIN_DICTIONARY_META.filter((meta) => meta.optionalHost !== true)
const OPTIONAL = BUILTIN_DICTIONARY_META.filter((meta) => meta.optionalHost === true)

function mountSection() {
  replies({ 'wt:get-config': () => ({ ok: true, config: CONFIG, keyState: 'ready' }) })
  return mount(DictionarySection)
}

describe('DictionarySection', () => {
  it('渲染内置词典与自定义词典列表', async () => {
    await customDictionariesItem.setValue([
      { id: 'custom:a1b2c3d4', label: 'My dict', hosts: ['tools.example.com'], entries: { A: '甲' }, enabled: true },
    ])
    const patches: Array<Record<string, unknown>> = []
    replies({
      'wt:get-config': () => ({ ok: true, config: CONFIG, keyState: 'ready' }),
      'wt:save-config': (m) => {
        const patch = m.patch as Partial<TranslationConfig>
        patches.push(patch as Record<string, unknown>)
        return { ok: true, config: { ...CONFIG, ...patch }, keyState: 'ready' }
      },
    })
    const wrapper = mount(DictionarySection)
    await flushPromises()
    const groups = wrapper.findAll('[data-test^="wt-dict-group-"]')
    expect(groups.map((g) => g.attributes('data-test'))).toEqual(
      DICTIONARY_CATEGORIES.map((category) => `wt-dict-group-${category}`),
    )
    expect(INSTALLED).toHaveLength(27)
    expect(OPTIONAL.length).toBeGreaterThanOrEqual(60)
    expect(wrapper.findAll('.wt-builtin-card')).toHaveLength(BUILTIN_DICTIONARY_META.length)
    expect(wrapper.get('[data-test="wt-dict-group-ai-code"] [data-test="wt-dict-colab"]').text()).toContain(
      'Google Colab',
    )
    for (const meta of BUILTIN_DICTIONARY_META) {
      const switches = wrapper.findAll(`[data-test="wt-dict-${meta.id}"] [role="switch"]`)
      expect(switches).toHaveLength(1)
      const inGroup = wrapper.get(
        `[data-test="wt-dict-group-${meta.category}"] [data-test="wt-dict-${meta.id}"] [role="switch"]`,
      )
      // 未授权的按需站点显示为关闭，打开时再申请权限；原有站点随安装授权默认开启
      expect(inGroup.attributes('aria-checked'), meta.id).toBe(meta.optionalHost === true ? 'false' : 'true')
    }
    expect(
      wrapper.find('[data-test="wt-dict-group-ai-model"] [data-test="wt-dict-openrouter"] [role="switch"]').exists(),
    ).toBe(true)
    expect(
      wrapper.find('[data-test="wt-dict-group-cloud"] [data-test="wt-dict-railway"] [role="switch"]').exists(),
    ).toBe(true)
    expect(wrapper.find('[data-test="wt-dict-group-finance"] [data-test="wt-dict-tradingview"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="wt-dict-group-media"] [data-test="wt-dict-x"]').exists()).toBe(true)
    expect(wrapper.findAll('.wt-builtin-access')).toHaveLength(OPTIONAL.length)
    expect(wrapper.get('[data-test="wt-dict-devin"]').find('[role="switch"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="wt-dict-cursor"]').find('[role="switch"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="wt-custom-dict-custom:a1b2c3d4"]').text()).toContain('My dict')
    expect(wrapper.get('[data-test="wt-custom-dict-custom:a1b2c3d4"]').text()).toContain('tools.example.com')

    const openrouterSwitch = wrapper.get('[data-test="wt-dict-openrouter"]').find('[role="switch"]')
    await openrouterSwitch.trigger('click')
    await flushPromises()
    expect(patches).toEqual([{ disabledDictionaries: ['openrouter'] }])
    expect(openrouterSwitch.attributes('aria-checked')).toBe('false')
    wrapper.unmount()
  })

  it('已授「所有网站」权限时按需站点自动开启，不显示授权提示', async () => {
    vi.mocked(fakeBrowser.permissions.contains).mockImplementation(async () => true)
    const wrapper = mountSection()
    await flushPromises()
    for (const meta of OPTIONAL) {
      expect(wrapper.get(`[data-test="wt-dict-${meta.id}"] [role="switch"]`).attributes('aria-checked'), meta.id).toBe(
        'true',
      )
    }
    expect(wrapper.findAll('.wt-builtin-access')).toHaveLength(0)
    wrapper.unmount()
  })

  it('打开按需站点时在点击中申请该站权限；拒绝则保持关闭', async () => {
    const request = vi.spyOn(fakeBrowser.permissions, 'request').mockImplementation(async () => false)
    const patches: Array<Record<string, unknown>> = []
    replies({
      'wt:get-config': () => ({ ok: true, config: CONFIG, keyState: 'ready' }),
      'wt:save-config': (m) => {
        patches.push(m.patch as Record<string, unknown>)
        return { ok: true, config: { ...CONFIG, ...(m.patch as Partial<TranslationConfig>) }, keyState: 'ready' }
      },
    })
    const wrapper = mount(DictionarySection)
    await flushPromises()
    const chatgpt = wrapper.get('[data-test="wt-dict-chatgpt"] [role="switch"]')
    await chatgpt.trigger('click')
    await flushPromises()
    expect(request).toHaveBeenLastCalledWith({
      origins: ['https://*.chatgpt.com/*', 'https://*.platform.openai.com/*'],
    })
    expect(chatgpt.attributes('aria-checked')).toBe('false')
    expect(useToasts().value.at(-1)?.key).toBe('wtPermissionDenied')
    expect(patches).toEqual([])

    request.mockImplementation(async () => true)
    await chatgpt.trigger('click')
    await flushPromises()
    expect(chatgpt.attributes('aria-checked')).toBe('true')
    expect(
      wrapper.find('[data-test="wt-dict-chatgpt"]').element.closest('li')?.querySelector('.wt-builtin-access'),
    ).toBeNull()
    expect(patches).toEqual([{ disabledDictionaries: [] }])
    wrapper.unmount()
  })

  it('按名称或域名即时筛选，搜索时展开被收起的分类，无结果时提示', async () => {
    const wrapper = mountSection()
    await flushPromises()
    const finance = wrapper.get('[data-test="wt-dict-group-finance"]')
    ;(finance.element as HTMLDetailsElement).open = false
    await finance.trigger('toggle')
    expect((finance.element as HTMLDetailsElement).open).toBe(false)

    const search = wrapper.get('input[data-test="wt-dict-search"]')
    await search.setValue('finance.yahoo')
    expect(wrapper.findAll('.wt-builtin-card')).toHaveLength(1)
    expect(wrapper.findAll('[data-test^="wt-dict-group-"]').map((g) => g.attributes('data-test'))).toEqual([
      'wt-dict-group-finance',
    ])
    expect((wrapper.get('[data-test="wt-dict-group-finance"]').element as HTMLDetailsElement).open).toBe(true)

    await search.setValue('GitLab')
    expect(wrapper.findAll('.wt-builtin-card').map((card) => card.find('[data-test]').attributes('data-test'))).toEqual(
      ['wt-dict-gitlab'],
    )

    await search.setValue('no-such-site.example')
    expect(wrapper.findAll('.wt-builtin-card')).toHaveLength(0)
    expect(wrapper.find('[data-test="wt-dict-no-match"]').exists()).toBe(true)

    await search.setValue('')
    expect(wrapper.findAll('.wt-builtin-card')).toHaveLength(BUILTIN_DICTIONARY_META.length)
    expect((wrapper.get('[data-test="wt-dict-group-finance"]').element as HTMLDetailsElement).open).toBe(false)
    wrapper.unmount()
  })

  it('新建表单缺名称与无效行计数提示且不保存', async () => {
    const wrapper = mountSection()
    await flushPromises()
    await wrapper.get('[data-test="wt-dict-new"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="wt-dict-import"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="wt-dict-entries"]').setValue('Settings = 设置\nbroken line\n= empty')
    await wrapper.get('[data-test="wt-dict-save"]').trigger('submit')
    await flushPromises()
    expect(useToasts().value.at(-1)?.key).toBe('wtDictionaryLimit')
    expect(await customDictionariesItem.getValue()).toHaveLength(0)
    await wrapper.get('[data-test="wt-dict-name"]').setValue('X')
    await wrapper.get('[data-test="wt-dict-hosts"]').setValue('tools.example.com')
    await wrapper.get('[data-test="wt-dict-save"]').trigger('submit')
    await flushPromises()
    expect(useToasts().value.at(-1)?.key).toBe('wtDictionaryInvalidLines')
    expect(useToasts().value.at(-1)?.params).toMatchObject({ count: 2 })
    expect(await customDictionariesItem.getValue()).toHaveLength(0)
    wrapper.unmount()
  })

  it('权限拒绝时不保存自定义词典开关与表单', async () => {
    vi.spyOn(fakeBrowser.permissions, 'request').mockImplementation(async () => false)
    await customDictionariesItem.setValue([
      { id: 'custom:a1b2c3d4', label: 'D', hosts: ['tools.example.com'], entries: { A: '甲' }, enabled: false },
    ])
    const wrapper = mountSection()
    await flushPromises()
    await wrapper.get('[data-test="wt-dict-enabled-custom:a1b2c3d4"]').find('[role="switch"]').trigger('click')
    await flushPromises()
    expect((await customDictionariesItem.getValue())[0]?.enabled).toBe(false)
    expect(useToasts().value.at(-1)?.key).toBe('wtPermissionDenied')
    wrapper.unmount()
  })

  it('导入 JSON 填充新建表单', async () => {
    const wrapper = mountSection()
    await flushPromises()
    const file = new File(
      [JSON.stringify({ label: 'Imported', hosts: ['docs.example.com'], entries: { Deploy: '部署' } })],
      'd.json',
      { type: 'application/json' },
    )
    const input = wrapper.get('input[type="file"]')
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    await input.trigger('change')
    await flushPromises()
    expect((wrapper.get('[data-test="wt-dict-name"]').element as HTMLInputElement).value).toBe('Imported')
    expect((wrapper.get('[data-test="wt-dict-hosts"]').element as HTMLInputElement).value).toContain('docs.example.com')
    expect((wrapper.get('[data-test="wt-dict-entries"]').element as HTMLTextAreaElement).value).toContain(
      'Deploy = 部署',
    )
    expect(wrapper.find('[data-test="wt-dict-import-save-hint"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('可视化展示无效行号、支持填入示例与一键剔除无效行，以及无 label JSON 文件名回退与滚入视口', async () => {
    vi.spyOn(fakeBrowser.permissions, 'request').mockImplementation(async () => true)
    const scrollSpy = vi.fn()
    const origScroll = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy
    const wrapper = mountSection()
    try {
      await flushPromises()
      const messyJson =
        '\uFEFF// comment\n{"url": "https://app.example.com/dashboard?tab=1", "entries": [{"source": "Watch", "target": "观看"},]}'
      const file = new File([messyJson], 'my-site-dict.json', { type: 'application/json' })
      const input = wrapper.get('input[type="file"]')
      Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
      await input.trigger('change')
      await flushPromises()

      expect((wrapper.get('[data-test="wt-dict-name"]').element as HTMLInputElement).value).toBe('my-site-dict')
      expect((wrapper.get('[data-test="wt-dict-hosts"]').element as HTMLInputElement).value).toBe('app.example.com')
      expect(wrapper.find('[data-test="wt-dict-import-save-hint"]').exists()).toBe(true)
      expect(scrollSpy).toHaveBeenCalled()

      await wrapper
        .get('[data-test="wt-dict-hosts"]')
        .setValue('https://docs.example.com/guide?x=1，https://sub.example.com/a')
      await wrapper.get('[data-test="wt-dict-hosts"]').trigger('blur')
      expect((wrapper.get('[data-test="wt-dict-hosts"]').element as HTMLInputElement).value).toBe(
        'docs.example.com, sub.example.com',
      )

      await wrapper.get('[data-test="wt-dict-entries"]').setValue('A=B\nbroken line\n| C | D |\n|---|---|\n= empty')
      await flushPromises()
      const items = wrapper.findAll('[data-test="wt-dict-invalid-line-item"]')
      expect(items).toHaveLength(2)
      expect(items[0]?.text()).toContain('2')
      expect(items[0]?.text()).toContain('broken line')
      expect(items[1]?.text()).toContain('5')

      await wrapper.get('[data-test="wt-dict-strip-invalid"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-test="wt-dict-invalid-lines"]').exists()).toBe(false)

      await wrapper.get('[data-test="wt-dict-fill-example"]').trigger('click')
      await flushPromises()
      expect((wrapper.get('[data-test="wt-dict-entries"]').element as HTMLTextAreaElement).value).toContain(
        'Settings =',
      )

      await wrapper.get('[data-test="wt-dict-save"]').trigger('submit')
      await flushPromises()
      const saved = await customDictionariesItem.getValue()
      expect(saved).toHaveLength(1)
      expect(saved[0]).toMatchObject({
        label: 'my-site-dict',
        hosts: ['docs.example.com', 'sub.example.com'],
        entries: expect.objectContaining({ A: 'B', C: 'D' }),
      })
    } finally {
      HTMLElement.prototype.scrollIntoView = origScroll
      wrapper.unmount()
    }
  })
})
