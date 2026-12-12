import type { LiveSite } from './live-source'
export type MediaScene = 'vod' | 'live' | 'meeting'

// The background may run this exact function in an isolated world before the page controller exists.
// Keep the implementation self-contained. Only an enum crosses the extension messaging boundary.
export function probeMediaScene(doc: Document | null, href: string, nativeSite: true): LiveSite | undefined
export function probeMediaScene(doc?: Document | null, href?: string, nativeSite?: false): MediaScene | undefined
export function probeMediaScene(
  doc: Document | null = typeof document === 'undefined' ? null : document,
  href = doc?.location?.href ?? '',
  nativeSite = false,
): MediaScene | LiveSite | undefined {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return
  const { hostname: host, pathname: path } = url
  let site: LiveSite | undefined
  if (url.protocol === 'https:' && !url.port) {
    if (
      ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'].includes(host) &&
      (/^\/i\/spaces\/[\w-]+(?:\/(?:peek|speakers))?\/?$/.test(path) ||
        doc?.querySelector(
          '[data-testid="audioSpacePlayer"],[data-testid="SpaceDock"] audio,[data-testid="SpaceCaptions"],[data-testid="audioSpaceCaptions"],[data-space-captions]',
        ))
    )
      site = 'spaces'
    else if (
      ['discord.com', 'canary.discord.com', 'ptb.discord.com'].includes(host) &&
      /^\/channels\/(?:@me|\d+)\/\d+(?:\/|$)/.test(path) &&
      doc?.querySelector(
        '[data-testid="voice-call"],[data-testid="voice-panel"][data-connected="true"],[class*="voiceConnection_"],[aria-label="Voice Connected" i],[data-testid="voice-captions"],[data-voice-captions]',
      )
    )
      site = 'discord'
    else if (
      (host === 'podcasts.apple.com' && /^\/(?:[a-z]{2}\/)?podcast\//i.test(path) && url.searchParams.has('i')) ||
      (host === 'open.spotify.com' && /^\/(?:intl-[\w-]+\/)?episode\/[\w-]+\/?$/.test(path))
    )
      site = 'podcast'
    else if (host === 'meet.google.com' && /^\/(?:[a-z]{3}-[a-z]{4}-[a-z]{3}|lookup\/[\w-]+)\/?$/.test(path))
      site = 'meet'
    else if (
      ['teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft'].includes(host) &&
      (/^\/(?:v2(?:\/|$)|l\/meetup-join\/|meet(?:\/|$))/.test(path) ||
        (/^\/_\/?$/.test(path) &&
          /^#\/(?:meet|meeting|meetup-join|l\/meetup-join|modern-calling)(?:[/?]|$)/i.test(url.hash)))
    )
      site = 'teams'
    else if ((host === 'zoom.us' || host.endsWith('.zoom.us')) && /^\/wc\//.test(path)) site = 'zoom'
    else if (host === 'live.bilibili.com' && /^\/\d+\/?$/.test(path)) site = 'bilibili'
    else if (
      ['twitch.tv', 'www.twitch.tv'].includes(host) &&
      /^\/\w+\/?$/.test(path) &&
      !/^\/(?:directory|downloads|settings|subscriptions|wallet|inventory|search|videos|jobs|login|signup|drops)\/?$/.test(
        path,
      )
    )
      site = 'twitch'
    else if (
      ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host) &&
      (/^\/live\/[\w-]+\/?$/.test(path) ||
        (path === '/watch' &&
          url.searchParams.has('v') &&
          doc?.querySelector('#movie_player.ytp-live video,.html5-video-player.ytp-live video')))
    )
      site = 'youtube'
  }
  // Embedded voice notes inside a social timeline or text chat are not podcast sessions.
  const social = /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$|^(?:(?:canary|ptb)\.)?discord\.com$/.test(host)
  if (
    !site &&
    !social &&
    doc &&
    !doc.querySelector('video') &&
    doc.querySelector(
      '[itemtype$="/PodcastEpisode"],[data-podcast-transcript],[data-testid="episode-transcript"],[itemprop="transcript"],audio[controls][src],audio[controls] source[src]',
    )
  )
    site = 'podcast'
  if (nativeSite) return site
  if (site) return ['youtube', 'twitch', 'bilibili'].includes(site) ? 'live' : 'meeting'
  return doc?.querySelector('video') ? 'vod' : undefined
}

export const mediaScene = (doc: Document = document): MediaScene | undefined => probeMediaScene(doc)
