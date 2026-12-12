import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TRANSLATION_CONFIG,
  sanitizeTranslationConfig,
  transcriptionUrl,
} from '../../../src/translation/config'
import { exportConfigBackup, parseConfigBackup } from '../../../src/translation/config-backup'
import {
  isContentTranslationMessage,
  isContentTranslationReply,
  isTranslationMessage,
  isTranslationReply,
} from '../../../src/translation/messages'

describe('视频字幕设置与音频协议', () => {
  it('媒体命令严格校验目标、开关意图与纪要回复', () => {
    const url = 'https://x.com/i/spaces/room'
    const toggle = {
      type: 'wt:media-action',
      tabId: 8,
      url,
      documentId: 'room-document',
      action: 'toggle',
      enabled: true,
    } as const
    expect(isTranslationMessage(toggle)).toBe(true)
    for (const patch of [{ enabled: 1 }, { tabId: -1 }, { extra: true }, { action: 'export' }, { url: 'file:///x' }])
      expect(isTranslationMessage({ ...toggle, ...patch })).toBe(false)
    const view = { type: 'wt:media-view', url } as const
    const state = { ok: true, scene: 'meeting', enabled: true, pip: false, transcript: false }
    expect(isContentTranslationMessage({ ...view, action: 'toggle', enabled: false })).toBe(true)
    expect(isContentTranslationMessage({ ...view, enabled: true })).toBe(false)
    expect(isContentTranslationReply(state, view)).toBe(true)
    expect(isContentTranslationReply({ ...state, markdown: 'notes' }, view)).toBe(false)
    expect(isContentTranslationReply({ ...state, markdown: 'notes' }, { ...view, action: 'export' })).toBe(true)
    expect(isTranslationReply({ ok: true, gestureRequired: true }, toggle)).toBe(false)
    expect(isTranslationReply({ ...state, tabId: 8 }, { type: 'wt:media-scene' })).toBe(false)
    expect(isTranslationReply({ ...state, text: 'private data' }, { type: 'wt:media-scene' })).toBe(false)
  })

  it('旧设置和旧备份升级后默认启用文字字幕，转写端点留空', () => {
    const backup = JSON.parse(exportConfigBackup(DEFAULT_TRANSLATION_CONFIG))
    delete backup.config.videoSubtitleEnabled
    delete backup.config.asrBaseUrl
    delete backup.config.asrModel
    const defaults = { videoSubtitleEnabled: true, asrBaseUrl: '', asrModel: '' }
    expect(sanitizeTranslationConfig(backup.config)).toMatchObject(defaults)
    expect(parseConfigBackup(JSON.stringify(backup))).toMatchObject({ ok: true, config: defaults })
  })

  it('端点支持本地节点、分版本接口和已保存的主模型路径', () => {
    expect(transcriptionUrl('http://127.0.0.1:8000')).toBe('http://127.0.0.1:8000/v1/audio/transcriptions')
    const base = 'https://asr.example/api/v1'
    for (const path of ['', '/chat/completions', '/responses', '/audio/transcriptions/']) {
      expect(transcriptionUrl(base + path)).toBe(base + '/audio/transcriptions')
    }
    for (const value of ['http://other.example', 'https://k:secret@asr.example', 'https://asr.example/?token=k']) {
      expect(transcriptionUrl(value)).toBe('')
      expect(isTranslationMessage({ type: 'wt:save-config', patch: { asrBaseUrl: value } })).toBe(false)
    }
    expect(isTranslationMessage({ type: 'wt:save-config', patch: { asrModel: 'a\nb' } })).toBe(false)
    expect(isTranslationMessage({ type: 'wt:save-config', patch: { videoSubtitleEnabled: 1 } })).toBe(false)
  })

  it('启动需要明确标签页和 HTTP(S) 地址，内容消息只接受有界文本', () => {
    const request = {
      type: 'wt:video-audio',
      action: 'start',
      tabId: 7,
      url: 'https://meet.google.com/sample',
    } as const
    expect(isTranslationMessage(request)).toBe(true)
    expect(isTranslationMessage({ ...request, tabId: -1 })).toBe(false)
    expect(isTranslationMessage({ ...request, url: undefined })).toBe(false)
    expect(isTranslationMessage({ ...request, origin: 'https://other.test' })).toBe(false)
    expect(isTranslationReply({ ok: true, active: true }, request)).toBe(false)
    expect(isTranslationReply({ ok: true, active: true, tabId: 7, url: request.url }, request)).toBe(true)
    const feed = { type: 'wt:video-audio-feed', active: true, url: request.url, text: 'Test.' }
    expect(isContentTranslationMessage(feed)).toBe(true)
    expect(isTranslationMessage(feed)).toBe(false)
    expect(isContentTranslationMessage({ ...feed, active: false })).toBe(false)
    expect(isContentTranslationMessage({ ...feed, text: 'a'.repeat(1501) })).toBe(false)
  })
})
