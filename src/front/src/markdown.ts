const WIKILINK_TOKEN_RE = /\[\[entry:([a-zA-Z0-9_-]+)(?:\|([^\]]*))?\]\]/g;

function normalizeWrappingSpaces(text: string): string {
  // Replace non-breaking spaces (often introduced by pasting from rich text / contenteditable)
  // with regular breakable spaces so paragraphs wrap cleanly at word boundaries.
  return text.replace(/\u00A0/g, ' ');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (/^(?:javascript|vbscript|data:text\/html)/i.test(trimmed)) {
    return '';
  }
  return escapeHtml(trimmed);
}

function renderInlineMarkdown(text: string, titleLookup?: Record<string, string>): string {
  // Collapse accidental spaces between a wikilink token and attached punctuation/possessives
  // (e.g. "[[entry:...|Lyra]] 's sister" -> "[[entry:...|Lyra]]'s sister").
  const tightened = normalizeWrappingSpaces(text).replace(
    /(\[\[entry:[a-zA-Z0-9_-]+(?:\|[^\]]*)?\]\])[ \t]+(?=(?:['’]s\b|[.,)\]]))/g,
    '$1'
  );
  let out = escapeHtml(tightened);

  // Wikilinks: [[entry:<id>|Label]] or [[entry:<id>]]
  out = out.replace(
    WIKILINK_TOKEN_RE,
    (_m, id: string, rawLabel?: string) => {
      const label = (rawLabel && rawLabel.trim()) || titleLookup?.[id] || id;
      return `<span data-wikilink-id="${id}" data-wikilink-label="${escapeHtml(label)}" class="wikilink-chip">${escapeHtml(label)}</span>`;
    }
  );

  // Inline images ![alt](url)
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, url: string) => {
    const safeUrl = sanitizeUrl(url.replace(/&amp;/g, '&').replace(/&quot;/g, '"'));
    return safeUrl ? `<img src="${safeUrl}" alt="${alt}" />` : '';
  });

  // Inline code
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic
  out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');

  return out;
}

/**
 * Converts our Markdown dialect (including [[entry:<id>|Label]] tokens) to HTML
 * suitable for Tiptap editor initialization and clean read-only rendering.
 */
export function markdownToHtml(md: string, titleLookup?: Record<string, string>): string {
  if (!md || !md.trim()) {
    return '<p></p>';
  }

  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];
  let inUl = false;
  let inOl = false;
  let inQuote = false;
  let inCode = false;
  let codeLines: string[] = [];

  const closeListsAndQuotes = () => {
    if (inUl) {
      html.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      html.push('</ol>');
      inOl = false;
    }
    if (inQuote) {
      html.push('</blockquote>');
      inQuote = false;
    }
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      closeListsAndQuotes();
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (!line.trim()) {
      closeListsAndQuotes();
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      closeListsAndQuotes();
      const level = heading[1].length;
      html.push(`<h${level}>${renderInlineMarkdown(heading[2], titleLookup)}</h${level}>`);
      continue;
    }

    const ulMatch = line.match(/^\s*[-*]\s+(.*)$/);
    if (ulMatch) {
      if (inOl) {
        html.push('</ol>');
        inOl = false;
      }
      if (inQuote) {
        html.push('</blockquote>');
        inQuote = false;
      }
      if (!inUl) {
        html.push('<ul>');
        inUl = true;
      }
      html.push(`<li>${renderInlineMarkdown(ulMatch[1], titleLookup)}</li>`);
      continue;
    }

    const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
    if (olMatch) {
      if (inUl) {
        html.push('</ul>');
        inUl = false;
      }
      if (inQuote) {
        html.push('</blockquote>');
        inQuote = false;
      }
      if (!inOl) {
        html.push('<ol>');
        inOl = true;
      }
      html.push(`<li>${renderInlineMarkdown(olMatch[1], titleLookup)}</li>`);
      continue;
    }

    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      if (inUl) {
        html.push('</ul>');
        inUl = false;
      }
      if (inOl) {
        html.push('</ol>');
        inOl = false;
      }
      if (!inQuote) {
        html.push('<blockquote>');
        inQuote = true;
      }
      html.push(`<p>${renderInlineMarkdown(quoteMatch[1], titleLookup)}</p>`);
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      closeListsAndQuotes();
      html.push('<hr />');
      continue;
    }

    const imgOnly = line.trim().match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgOnly) {
      closeListsAndQuotes();
      const safeUrl = sanitizeUrl(imgOnly[2]);
      if (safeUrl) {
        html.push(`<img src="${safeUrl}" alt="${escapeHtml(imgOnly[1])}" />`);
      }
      continue;
    }

    closeListsAndQuotes();
    html.push(`<p>${renderInlineMarkdown(line, titleLookup)}</p>`);
  }

  closeListsAndQuotes();
  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }
  return html.join('\n');
}

function serializeInline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return normalizeWrappingSpaces(node.textContent || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  const wikiId = el.getAttribute('data-wikilink-id');
  if (wikiId) {
    const label = (el.getAttribute('data-wikilink-label') || el.textContent || wikiId).trim();
    return `[[entry:${wikiId}|${label}]]`;
  }

  if (tag === 'img') {
    const src = el.getAttribute('src') || '';
    const alt = el.getAttribute('alt') || '';
    return `![${alt}](${src})`;
  }
  if (tag === 'br') {
    return '\n';
  }

  const inner = Array.from(el.childNodes).map(serializeInline).join('');
  if (tag === 'strong' || tag === 'b') return inner ? `**${inner}**` : '';
  if (tag === 'em' || tag === 'i') return inner ? `*${inner}*` : '';
  if (tag === 'code') return inner ? `\`${inner}\`` : '';
  return inner;
}

/**
 * Serializes Tiptap HTML back into clean Markdown preserving [[entry:<id>|Label]] tokens.
 */
export function htmlToMarkdown(html: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const blocks: string[] = [];

  for (const child of Array.from(doc.body.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const txt = (child.textContent || '').trim();
      if (txt) blocks.push(txt);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      const level = Number(tag[1]);
      const content = Array.from(el.childNodes).map(serializeInline).join('').trim();
      blocks.push(`${'#'.repeat(level)} ${content}`);
    } else if (tag === 'p') {
      const content = Array.from(el.childNodes).map(serializeInline).join('').trim();
      if (content) blocks.push(content);
    } else if (tag === 'ul') {
      const items = Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() === 'li')
        .map((li) => `- ${Array.from(li.childNodes).map(serializeInline).join('').trim()}`);
      if (items.length) blocks.push(items.join('\n'));
    } else if (tag === 'ol') {
      const items = Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() === 'li')
        .map((li, idx) => `${idx + 1}. ${Array.from(li.childNodes).map(serializeInline).join('').trim()}`);
      if (items.length) blocks.push(items.join('\n'));
    } else if (tag === 'blockquote') {
      const inner = Array.from(el.children)
        .map((c) => `> ${Array.from(c.childNodes).map(serializeInline).join('').trim()}`)
        .join('\n');
      if (inner) blocks.push(inner);
    } else if (tag === 'pre') {
      const code = el.textContent || '';
      blocks.push('```\n' + code.replace(/\n$/, '') + '\n```');
    } else if (tag === 'hr') {
      blocks.push('---');
    } else if (tag === 'img') {
      const src = el.getAttribute('src') || '';
      const alt = el.getAttribute('alt') || '';
      blocks.push(`![${alt}](${src})`);
    } else {
      const content = Array.from(el.childNodes).map(serializeInline).join('').trim();
      if (content) blocks.push(content);
    }
  }

  return blocks.join('\n\n');
}

/**
 * Extracts unique referenced entry IDs from `[[entry:<id>|Label]]` tokens in order of appearance.
 */
export function extractWikilinkIds(md: string): string[] {
  if (!md) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const match of md.matchAll(WIKILINK_TOKEN_RE)) {
    const id = match[1];
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

/**
 * Strips wikilink tokens and Markdown syntax into a clean plain-text excerpt.
 */
export function stripMarkdownExcerpt(md: string, maxLength = 220): string {
  if (!md) return '';
  const cleaned = normalizeWrappingSpaces(md)
    .replace(WIKILINK_TOKEN_RE, (_m, id: string, rawLabel?: string) => (rawLabel && rawLabel.trim()) || id)
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/[#*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  return cleaned.slice(0, maxLength).trimEnd() + '...';
}
