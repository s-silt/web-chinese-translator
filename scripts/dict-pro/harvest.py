"""Colab：并发打开 sites.json 中的公开页，采集界面控件文字。
用法（Colab 会话内）：python harvest.py <sites.json> <harvest.json> [每站页数，默认全部]
每页一个匿名浏览器上下文，硬超时 10 秒：导航 7 秒未完成也读取已渲染的 DOM；不加载图片、媒体与字体。
"""
import asyncio
import json
import sys
import time

from playwright.async_api import async_playwright

PAGE_TIMEOUT = 10.0
NAVIGATION_TIMEOUT = 7.0
CONCURRENCY = 8
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"
)

# 只收控件与导航文字：按钮、链接、标签页、菜单项、表头、表单标签、占位符与无障碍名称
EXTRACT = r"""() => {
  const out = new Map()
  const add = (raw, kind) => {
    if (!raw) return
    const text = raw.replace(/\s+/g, ' ').trim()
    if (text.length < 2 || text.length > 40 || !/^[A-Za-z]/.test(text)) return
    if (text.split(' ').length > 5) return
    const key = kind + '\u0001' + text
    out.set(key, (out.get(key) || 0) + 1)
  }
  const controls = 'a,button,summary,label,th,option,legend,[role=button],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=link],[role=switch],[role=checkbox],[role=columnheader],nav li'
  for (const el of document.querySelectorAll(controls)) {
    if (el.closest('article p, [contenteditable="true"]')) continue
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ')
    add(own.trim() ? own : el.textContent, 'text')
  }
  for (const el of document.querySelectorAll('[aria-label],[placeholder],[title]')) {
    add(el.getAttribute('aria-label'), 'attr')
    add(el.getAttribute('placeholder'), 'attr')
    add(el.getAttribute('title'), 'attr')
  }
  for (const el of document.querySelectorAll('input[type=submit],input[type=button]')) add(el.getAttribute('value'), 'attr')
  return [...out].map(([key, count]) => {
    const [kind, text] = key.split('\u0001')
    return { text, kind, count }
  })
}"""


async def visit(browser, site, url, sem, results):
    async with sem:
        started = time.monotonic()
        context = await browser.new_context(locale="en-US", user_agent=UA, viewport={"width": 1366, "height": 900})
        try:
            page = await context.new_page()
            await page.route(
                "**/*",
                lambda route: route.abort()
                if route.request.resource_type in ("image", "media", "font")
                else route.continue_(),
            )

            async def run():
                status = 0
                try:
                    response = await asyncio.wait_for(page.goto(url, wait_until="domcontentloaded"), NAVIGATION_TIMEOUT)
                    status = response.status if response else 0
                    await page.wait_for_timeout(1500)
                except asyncio.TimeoutError:
                    status = -1
                return status, page.url, await page.evaluate(EXTRACT)

            status, final_url, strings = await asyncio.wait_for(run(), PAGE_TIMEOUT)
            results.append({"site": site, "url": url, "finalUrl": final_url, "status": status, "strings": strings,
                            "seconds": round(time.monotonic() - started, 2)})
        except Exception as error:  # noqa: BLE001 — 单页失败只记录，不影响其他页
            results.append({"site": site, "url": url, "error": type(error).__name__,
                            "seconds": round(time.monotonic() - started, 2)})
        finally:
            await context.close()


async def main(sites_path, out_path, per_site):
    registry = json.load(open(sites_path, encoding="utf-8"))
    jobs = [(site, url) for site, info in registry["existing"].items() for url in info["urls"][:per_site]]
    jobs += [(info["id"], url) for info in registry["added"] for url in info["urls"][:per_site]]
    started = time.monotonic()
    results = []
    sem = asyncio.Semaphore(CONCURRENCY)
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=["--disable-dev-shm-usage", "--no-sandbox"])
        await asyncio.gather(*(visit(browser, site, url, sem, results) for site, url in jobs))
        await browser.close()
    json.dump({"seconds": round(time.monotonic() - started, 1), "pages": results},
              open(out_path, "w", encoding="utf-8"), ensure_ascii=False)
    ok = sum(1 for r in results if "error" not in r)
    sys.stdout.write(f"pages {len(results)} ok {ok} seconds {time.monotonic() - started:.1f}\n")


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else None))
