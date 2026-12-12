<h1 align="center">
  <img src="public/icon/128.png" width="72" height="72" alt=""><br>
  Web Chinese Translator
</h1>
<p align="center"><a href="README.md">简体中文</a> · English</p>

<p align="center">
  Translate webpages, drafts, and live captions with your own model endpoint<br>
  <sub>Supports 30-language mutual translation, optional language-learning tools, and offline UI dictionaries for GitHub and 101 popular sites.</sub>
</p>

<p align="center">
  <a href="https://github.com/s-silt/web-chinese-translator/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/s-silt/web-chinese-translator/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/s-silt/web-chinese-translator/releases/latest">Latest Release</a> &nbsp;·&nbsp; <a href="https://chromewebstore.google.com/detail/gbjmhoaejahffdnefecjfgkoifggpdhe">Chrome Web Store</a> &nbsp;·&nbsp; Chrome (MV3)&nbsp;·&nbsp; <a href="LICENSE">MIT</a>
</p>

## Feature demos

![Translate after a typing pause and restore the original](docs/demos/en-US/01-input.gif)

[View all demos and screenshots](docs/DEMOS.en.md)
Input translation replaces drafts after a typing pause by default. Choose manual mode to translate only when you press the shortcut. After replacement, choose Restore original or press Alt+Z to recover the draft from local memory.

| Core Capability               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Video and live captions**   | Videos display captions inside the player. Live streams show the last complete line above the current draft. In meetings, X Spaces, Discord voice calls, and podcasts, expand the bilingual transcript and copy it as Markdown. Supported browsers can show captions in an always-on-top window. For tabs without readable captions, start tab audio interpretation from the Chrome or Edge popup and choose a transcription endpoint in Settings. |
| **Webpage translation**       | Connect an endpoint compatible with OpenAI Chat Completions or Responses for full-page or per-site automatic translation across 30 languages (including RTL and space-free scripts). Replace the original text or show a translation below it with a subtle border, highlight, or underline. Hold Alt and hover to translate one paragraph                                                                                                         |
| **Reading, input & learning** | Selection translation and definitions, multilingual draft translation for chat input fields and web search boxes, plus optional blur-to-reveal masks, single-cue A-B replay, inline vocabulary glosses, mixed-draft writing tips, and a local vocabulary vault (Anki / Markdown export)                                                                                                                                                            |
| **Offline UI dictionaries**   | Menus and buttons on 101 popular sites across 14 languages (on-demand host access for 74 newly added sites; Cursor, Claude, Notion, YouTube, TradingView, arXiv, etc., spanning development, research, finance, design, productivity, commerce, and media) and GitHub are replaced locally without calling a model                                                                                                                                 |
| **Translation settings**      | Exclude sites, choose where the extension runs, set a per-page character limit, and select model profiles and translation styles. Input drafts use the main endpoint by default. To send drafts to the selected profile, enable “Also use this profile for input translation” in Translation tools. Lenient multi-format glossary and JSON dictionary import, plus credential-free settings backup export                                          |

To import glossary terms, enter `source = target` or `source -> target` on each line, or paste two spreadsheet columns. When a tab aligns the translation, a trailing space-separated `=`, `->`, or `=>` marks the end of the source. Blank lines and headers with three or more columns starting with `# ` are skipped. For a literal trailing operator, use a pair such as `["release =", "发行版"]`. **Copy glossary** preserves these characters automatically.

```text
Page text ──► Authorized site + Configured endpoint ──► Your model endpoint ──► In-place replacement    Sent on demand
    │                         │
    │         Sensitive pages skip automatic processing. Excluded sites disable model features. Incognito is unsupported.
    │
    └──► UI dictionaries (popular sites / GitHub / custom) ──► In-place replacement        Offline
```

## What's New in 0.6.4

- Fixed a bug that occasionally made the popup show translation progress from the previous tab after you switched tabs.
- If a chat reply streams in and translation fails partway through, retrying translates just the failed portion. Restoring the original also keeps text that arrived later.
- The “Dictionaries and glossary” and “Language learning” panels in Settings now load when you open them. You can switch sections in the same settings tab without losing an unsaved custom dictionary draft.
- Pages that request the same built-in dictionary at the same time now share a single request.

## Quick Start

1. Recommended: install on Chrome from the [Chrome Web Store](https://chromewebstore.google.com/detail/gbjmhoaejahffdnefecjfgkoifggpdhe) for automatic updates.
2. [Releases](https://github.com/s-silt/web-chinese-translator/releases/latest) only provides `web-chinese-translator-<version>-chrome.crx` and the `SHA256SUMS.txt` checksum file. The CRX package is intended for environments that permit self-hosted extension installation (such as enterprise policy, Linux, or development/testing setups; standard Chrome on Windows and macOS typically restricts sideloading CRX files); regular users should install from the Chrome Web Store. The Firefox build currently includes local GitHub Chinese localization only and is not distributed as a signed XPI in Releases; build it locally with `bun run build:firefox`.
3. Click "Configure model" or "Model settings" in the popup: choose a provider preset, enter your API Key and model name, and click "Save & connect". The connection badge shows latency or the reason for failure.
4. Open a supported English webpage and click "Translate this page" in the popup. Enable "Auto-translate this site" for sites you visit often.

| Task                                             | Entry Point                                                                                                                                                                                                          |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Translate or restore the current page            | Main button in the popup, or `Alt+T`                                                                                                                                                                                 |
| Always auto-translate a site                     | "Auto-translate this site" in the popup                                                                                                                                                                              |
| Never call a model on a site                     | "Exclude this site" in the popup (local dictionaries still work)                                                                                                                                                     |
| Translate selected text                          | Select text and right-click "Translate selected text", or press `Alt+S`                                                                                                                                              |
| Translate drafts in input fields or search boxes | Enable Input translation and grant access. In manual mode, press Alt+Enter by default. In ordinary input fields, the result panel also lets you pick a different language for that draft. You decide when to send it |
| Translate an online document editor              | Enable Input translation and grant access; supported safe plain text is replaced after typing stops, while complex formatting offers preview and copy only                                                           |
| Paste arbitrary text or Markdown                 | Use Text translation in the popup or webpage floating menu, up to 6000 characters per request; it reuses the existing model configuration and does not restore drafts after the window closes                        |
| Long article stops translating midway            | Raise "Per-page limit" in Settings, or click "Resume translation"                                                                                                                                                    |
| Add or override UI dictionary entries            | "Dictionaries and glossary" in Settings; for GitHub, use "GitHub rules"                                                                                                                                              |
| Full documentation                               | [Usage Guide](docs/USAGE.md) (Chinese)                                                                                                                                                                               |

In-place replacement is currently unsupported in Word for the web and desktop Word; use the text translation window to paste text instead. Editor compatibility depends on the version and document structure. Restoration checks current content and does not overwrite newer drafts with an old replacement record.

## Default Behavior & Boundaries

- **Model translation is off by default.** Provider endpoint presets are available, but you configure the endpoint and supply your own credentials. Webpage features send content only on enabled, authorized sites; the text window sends typed or pasted text only when you request a translation. Charges are governed by your agreement with the provider.
- **Per-page limit.** Defaults to about 50,000 characters per page, adjustable in Settings from 20,000 to 200,000 or Unlimited; once reached, remaining content stays in the original language.
- **UI dictionaries work offline.** UI entries for popular sites and GitHub are replaced locally; the GitHub dictionary includes both Simplified and Traditional Chinese sets—see [Usage Guide](docs/USAGE.md#github-汉化) (Chinese).
- **Sensitive pages are skipped.** Account, payment, mail, and similar pages are not auto-translated, and the popup displays "Skipped"; detection is heuristic and does not guarantee full coverage.
- **API Key is stored locally in plaintext.** Stored in the extension's IndexedDB, bound to the endpoint origin, and never synced with your browser account.
- **Not processed.** Cross-origin iframes, closed Shadow DOMs, and image subtitles; the extension does not run in incognito windows.

To interpret tab audio for the first time, select **Start interpreting** and accept the browser permission prompt. If the popup closes, click the toolbar icon again on the target tab to check its status. If the popup asks for a fresh tab, open the same page in a new tab when convenient and select **Start interpreting** there. You can keep an ongoing meeting in its original tab. When starting from Settings, follow the prompt to open the extension on the target tab.

For permissions, data handling, and network requests, see the [Privacy Policy](docs/PRIVACY.en.md).

## Development

**Self-hosted transcription.** Install `faster-whisper==1.2.1`, then run `python -B scripts/video-trans/colab-asr-server.py --device cuda` from the repository root. Use `http://127.0.0.1:8000/v1` and model `whisper-1` in the extension settings. The first run downloads the model. V5 tests cover the default English model. Pass `--model-dir <directory>` to use a local multilingual CTranslate2 model. The script lists the dependencies for Colab CUDA 13. For remote access, install `cloudflared`, set a random `ASR_BEARER_TOKEN` of at least 32 characters, and add `--tunnel`. Enter the tunnel URL and its transcription key in the extension.

```bash
bun install
bun run lint && bun run compile && bun run check:parity && bun run check:locale && bun run test
bun run build      # Load .output/chrome-mv3
```

Requires Bun 1.3+ and Node.js 22.13+. Read the [Glossary](docs/GLOSSARY.md) (Chinese) before editing dictionaries and keep Simplified and Traditional Chinese in sync. See [Development & Release](docs/DEVELOPMENT.md) (Chinese) for details. Report issues via [Issues](https://github.com/s-silt/web-chinese-translator/issues/new/choose).

## Credits & License

GitHub UI localization builds upon the upstream open-source project [setube/github-chinese](https://github.com/setube/github-chinese) (MIT), with terminology referencing [GitHub Official Chinese Docs](https://docs.github.com/zh) and [Pro Git (Chinese Edition)](https://git-scm.com/book/zh/v2); statistical language-identification features were trained offline from the [Tatoeba](https://tatoeba.org) corpus ([CC-BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/)). [MIT](LICENSE) © 2026 github-chinese contributors, web-chinese-translator contributors; third-party software and training/evaluation data notices are in [THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt).

Trademark Disclaimer: This extension is an independent third-party open-source project and has no official affiliation, partnership, or endorsement with GitHub, YouTube, Notion, TradingView, or any other listed website or brand.
