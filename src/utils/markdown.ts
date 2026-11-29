import DOMPurify from 'dompurify'
import { Marked } from 'marked'

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const markedInstance = new Marked({
  gfm: true,
  breaks: true,
})

markedInstance.use({
  renderer: {
    code({ text, lang }) {
      const safeLang = escapeHtml((lang || 'text').trim() || 'text')
      const safeCode = escapeHtml(text)
      const encoded = encodeURIComponent(text)
      return `
        <div class="code-block-wrapper">
          <div class="code-block-header">
            <span>${safeLang}</span>
            <button type="button" class="code-copy-btn" data-copy-code="${encoded}">複製</button>
          </div>
          <pre><code>${safeCode}</code></pre>
        </div>
      `
    },
    link({ href, title, tokens }) {
      const label = this.parser.parseInline(tokens)
      const safeHref = escapeHtml(href || '#')
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
      return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer"${titleAttr}>${label}</a>`
    },
  },
})

export function renderMarkdown(source: string): string {
  const rawHtml = markedInstance.parse(source || '') as string
  return DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ['target', 'rel', 'data-copy-code'],
  })
}
