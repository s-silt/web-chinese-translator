/** Labels describe the intended UI meaning. The held-out families are absent during fitting. */
export interface Layout {
  family: string
  split: 'train' | 'holdout'
  ui: boolean
  html: (word: string) => string
}

function sample(family: string, split: Layout['split'], ui: boolean, html: string): Layout {
  return { family, split, ui, html: (word) => html.replace('{}', word) }
}

export const layouts: readonly Layout[] = [
  sample('native-action', 'train', true, '<button data-target>{}</button>'),
  sample('anchor-nav', 'train', true, '<nav><a href="/settings" data-target>{}</a></nav>'),
  sample('role-tab', 'train', true, '<span role="tab" data-target>{}</span>'),
  sample('header-label', 'train', true, '<header><span data-target>{}</span></header>'),
  sample('table-column', 'train', true, '<table><tr><th data-target>{}</th></tr></table>'),
  sample('toolbar', 'train', true, '<div role="toolbar"><span data-target>{}</span></div>'),
  sample('aria-toggle', 'train', true, '<div aria-expanded="true"><span data-target>{}</span></div>'),
  sample('sentence-term', 'train', false, '<p>We use <span data-target>{}</span> to describe the example.</p>'),
  sample('article-quote', 'train', false, '<article>The term <em data-target>{}</em> occurs twice.</article>'),
  sample('quotation', 'train', false, '<blockquote><b data-target>{}</b> has several meanings here.</blockquote>'),
  sample(
    'figure-caption',
    'train',
    false,
    '<figure><figcaption>This diagram labels the word <i data-target>{}</i>.</figcaption></figure>',
  ),
  sample(
    'glossary-entry',
    'train',
    false,
    '<dl><dd>The word <b data-target>{}</b> is a noun in this sentence.</dd></dl>',
  ),
  sample(
    'narrative-fragment',
    'train',
    false,
    '<div>The manual spells it <span data-target>{}</span>, in title case.</div>',
  ),
  sample('section-heading', 'holdout', true, '<h3><strong data-target>{}</strong></h3>'),
  sample(
    'custom-item',
    'holdout',
    true,
    '<section role="menu"><div role="menuitem"><b data-target>{}</b></div></section>',
  ),
  sample('disclosure', 'holdout', true, '<details><summary><span data-target>{}</span></summary></details>'),
  sample('label-control', 'holdout', true, '<label for="setting"><em data-target>{}</em></label><input id="setting">'),
  sample('tree-entry', 'holdout', true, '<ul role="tree"><li role="treeitem"><span data-target>{}</span></li></ul>'),
  sample(
    'table-row-label',
    'holdout',
    true,
    '<table><tr><td><span data-target>{}</span></td><td>Enabled</td></tr></table>',
  ),
  sample('bare-toolbar-caption', 'holdout', true, '<div><span data-target>{}</span></div>'),
  sample('existing-bare-precise', 'holdout', true, '<div data-target>{}</div>'),
  sample('sidebar-menu', 'holdout', true, '<aside><ul><li data-target>{}</li></ul></aside>'),
  sample(
    'word-in-list',
    'holdout',
    false,
    '<ol><li>The example uses <strong data-target>{}</strong> in the imperative.</li></ol>',
  ),
  sample(
    'footnote',
    'holdout',
    false,
    '<footer>In this section, <em data-target>{}</em> denotes the quoted English word.</footer>',
  ),
  sample(
    'article-lead',
    'holdout',
    false,
    '<main><p><mark data-target>{}</mark> appears at the start of the quotation.</p></main>',
  ),
  sample(
    'table-vocabulary',
    'holdout',
    false,
    '<table><tr><td><span data-target>{}</span></td><td>A word in the example sentence.</td></tr></table>',
  ),
  sample('bare-quoted-word', 'holdout', false, '<div><span data-target>{}</span></div>'),
  sample('captioned-citation', 'holdout', false, '<aside>As the author wrote, “<cite data-target>{}</cite>”.</aside>'),
  sample('kbd-within-instruction', 'holdout', false, '<p>Type <kbd data-target>{}</kbd> before pressing Enter.</p>'),
]
