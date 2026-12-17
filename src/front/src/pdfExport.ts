import type { Entry, EntryContext, EntrySummary, Journal } from './types';
import { markdownToHtml } from './markdown';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function entryDeepLink(worldId: string, entryId: string): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('world', worldId);
  url.searchParams.set('entry', entryId);
  return url.toString();
}

export function journalDeepLink(worldId: string, journalId: string): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('world', worldId);
  url.searchParams.set('journal', journalId);
  return url.toString();
}

function absolutizeAssetUrls(html: string): string {
  const origin = window.location.origin;
  return html.replace(/src="(\/api\/[^"]+)"/g, (_m, path: string) => `src="${origin}${path}"`);
}

function convertWikiSpansToAnchors(html: string, worldId: string): string {
  return html.replace(
    /<span data-wikilink-id="([^"]+)" data-wikilink-label="([^"]*)" class="wikilink-chip">([\s\S]*?)<\/span>/g,
    (_m, entryId: string, _label: string, innerText: string) => {
      const href = escapeHtml(entryDeepLink(worldId, entryId));
      return `<a class="pdf-wikilink" href="${href}">${innerText}</a>`;
    }
  );
}

const PRINT_STYLES = `
  @page {
    size: A4;
    margin: 18mm 16mm;
  }
  * {
    box-sizing: border-box;
  }
  body {
    margin: 0;
    padding: 0;
    color: #1c1917;
    background: #ffffff;
    font-family: Georgia, Cambria, 'Times New Roman', serif;
    font-size: 11.5pt;
    line-height: 1.65;
  }
  .pdf-header {
    border-bottom: 1.5px solid #d6d3d1;
    padding-bottom: 12px;
    margin-bottom: 18px;
  }
  .pdf-meta-top {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    font-size: 8.5pt;
    color: #57534e;
    margin-bottom: 6px;
  }
  .pdf-meta-top a {
    color: #3b5bdb;
    text-decoration: none;
  }
  h1.pdf-title {
    margin: 0 0 8px;
    font-size: 24pt;
    line-height: 1.15;
    letter-spacing: -0.02em;
  }
  .pdf-badges {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .pdf-badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 8.5pt;
    font-weight: 600;
    text-transform: capitalize;
    background: #eef2ff;
    color: #3b5bdb;
    border: 1px solid #dbe4ff;
  }
  .pdf-props {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 12px 0 18px;
    padding: 10px 12px;
    background: #f8f7f4;
    border: 1px solid #e7e5e4;
    border-radius: 6px;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    font-size: 9pt;
  }
  .pdf-prop-item {
    margin-right: 10px;
  }
  .pdf-body h1, .pdf-body h2, .pdf-body h3 {
    break-after: avoid;
    page-break-after: avoid;
    margin: 1.1em 0 0.4em;
  }
  .pdf-body p {
    margin: 0.6em 0;
  }
  .pdf-body blockquote {
    border-left: 3px solid #3b5bdb;
    margin: 10px 0;
    padding: 4px 12px;
    color: #44403c;
    background: #f5f5f4;
  }
  .pdf-body img {
    max-width: 100%;
    height: auto;
    border-radius: 6px;
    margin: 10px 0;
    break-inside: avoid;
  }
  .pdf-body pre {
    background: #f5f5f4;
    padding: 10px;
    border-radius: 6px;
    font-size: 9pt;
    overflow-x: auto;
  }
  a.pdf-wikilink {
    color: #2f4fd0;
    text-decoration: underline;
    text-decoration-color: rgba(47, 79, 208, 0.45);
    font-weight: 600;
  }
  .pdf-map-box {
    margin: 18px 0;
    padding: 10px;
    border: 1px solid #e7e5e4;
    border-radius: 6px;
    break-inside: avoid;
  }
  .pdf-map-box img {
    max-width: 100%;
    max-height: 360px;
    object-fit: contain;
    display: block;
    margin: 6px auto 0;
  }
  .pdf-related {
    margin-top: 24px;
    padding-top: 14px;
    border-top: 1.5px solid #d6d3d1;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  }
  .pdf-related h2 {
    margin: 0 0 10px;
    font-size: 13pt;
    break-after: avoid;
  }
  .pdf-rel-group {
    margin-bottom: 12px;
    break-inside: avoid;
  }
  .pdf-rel-group h3 {
    margin: 0 0 6px;
    font-size: 9pt;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #57534e;
  }
  .pdf-rel-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .pdf-rel-list li {
    padding: 5px 0;
    border-bottom: 1px solid #f0eeea;
    font-size: 9.5pt;
  }
  .pdf-rel-list a {
    color: #2f4fd0;
    font-weight: 600;
    text-decoration: none;
  }
  .pdf-rel-kind {
    display: inline-block;
    margin-left: 6px;
    font-size: 8pt;
    color: #57534e;
    text-transform: capitalize;
  }
  .pdf-rel-excerpt {
    display: block;
    font-size: 8.5pt;
    color: #57534e;
    margin-top: 2px;
  }
  .pdf-footer {
    margin-top: 22px;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    font-size: 8pt;
    color: #78716c;
    display: flex;
    justify-content: space-between;
  }
`;

function printHtmlDocument(docTitle: string, bodyHtml: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) {
    document.body.removeChild(iframe);
    alert('Unable to open PDF print frame in this browser.');
    return;
  }

  doc.open();
  doc.write(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(docTitle)}</title>
    <style>${PRINT_STYLES}</style>
  </head>
  <body>${bodyHtml}</body>
</html>`);
  doc.close();

  const triggerPrint = () => {
    const prevTitle = document.title;
    document.title = docTitle;
    win.focus();
    win.print();
    window.setTimeout(() => {
      document.title = prevTitle;
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  const images = Array.from(doc.images);
  if (images.length === 0) {
    window.setTimeout(triggerPrint, 120);
    return;
  }

  let settled = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    window.setTimeout(triggerPrint, 120);
  };

  let remaining = images.length;
  const onDone = () => {
    remaining -= 1;
    if (remaining <= 0) finish();
  };

  for (const img of images) {
    if (img.complete) {
      onDone();
    } else {
      img.addEventListener('load', onDone, { once: true });
      img.addEventListener('error', onDone, { once: true });
    }
  }
  window.setTimeout(finish, 2500);
}

function renderEntryLinksGroup(title: string, worldId: string, items: EntrySummary[]): string {
  if (!items.length) return '';
  const lis = items
    .map((item) => {
      const href = escapeHtml(entryDeepLink(worldId, item.id));
      const excerpt = item.excerpt
        ? `<span class="pdf-rel-excerpt">${escapeHtml(item.excerpt)}</span>`
        : '';
      return `<li><a href="${href}">${escapeHtml(item.title)}</a><span class="pdf-rel-kind">(${escapeHtml(item.kind)})</span>${excerpt}</li>`;
    })
    .join('');
  return `<div class="pdf-rel-group"><h3>${escapeHtml(title)} (${items.length})</h3><ul class="pdf-rel-list">${lis}</ul></div>`;
}

export function exportEntryToPdf(params: {
  worldId: string;
  worldName: string;
  entry: Entry;
  context: EntryContext | null;
  entries: EntrySummary[];
}): void {
  const { worldId, worldName, entry, context, entries } = params;
  const titleLookup: Record<string, string> = {};
  for (const e of entries) titleLookup[e.id] = e.title;

  const rawBodyHtml = markdownToHtml(entry.content_md, titleLookup);
  const bodyHtml = absolutizeAssetUrls(convertWikiSpansToAnchors(rawBodyHtml, worldId));

  const breadcrumbHtml =
    context && context.ancestors.length > 0
      ? context.ancestors
          .map(
            (a) =>
              `<a href="${escapeHtml(entryDeepLink(worldId, a.id))}">${escapeHtml(a.title)}</a>`
          )
          .join(' &rsaquo; ') + ` &rsaquo; ${escapeHtml(entry.title)}`
      : escapeHtml(worldName);

  const propItems = Object.entries(entry.properties || {});
  const propsHtml = propItems.length
    ? `<div class="pdf-props">${propItems
        .map(
          ([k, v]) =>
            `<span class="pdf-prop-item"><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</span>`
        )
        .join('')}</div>`
    : '';

  const mapHtml = entry.map_asset
    ? `<div class="pdf-map-box">
         <div class="pdf-meta-top"><strong>Attached Map:</strong> ${escapeHtml(entry.title)}</div>
         <img src="${escapeHtml(window.location.origin + entry.map_asset.url)}" alt="${escapeHtml(entry.title)} map" />
       </div>`
    : '';

  const journalItems = context?.journal_mentions || [];
  const journalGroupHtml = journalItems.length
    ? `<div class="pdf-rel-group">
         <h3>Session Journal Mentions (${journalItems.length})</h3>
         <ul class="pdf-rel-list">
           ${journalItems
             .map((j) => {
               const href = escapeHtml(journalDeepLink(worldId, j.id));
               const dateLabel = j.in_world_date
                 ? `${j.in_world_date} (${j.real_date})`
                 : j.real_date;
               return `<li><a href="${href}">Session #${j.session_num}: ${escapeHtml(j.title)}</a><span class="pdf-rel-kind">${escapeHtml(dateLabel)}</span></li>`;
             })
             .join('')}
         </ul>
       </div>`
    : '';

  const relatedGroups = [
    renderEntryLinksGroup('Ancestors', worldId, context?.ancestors || []),
    renderEntryLinksGroup('Child Entries', worldId, context?.children || []),
    renderEntryLinksGroup('Outgoing Cross-References', worldId, context?.outgoing_links || []),
    renderEntryLinksGroup('Backlinks', worldId, context?.backlinks || []),
    journalGroupHtml,
  ]
    .filter(Boolean)
    .join('');

  const relatedSection = relatedGroups
    ? `<section class="pdf-related"><h2>Related Entries &amp; Links</h2>${relatedGroups}</section>`
    : '';

  const selfUrl = escapeHtml(entryDeepLink(worldId, entry.id));

  const html = `
    <header class="pdf-header">
      <div class="pdf-meta-top">${escapeHtml(worldName)} &middot; ${breadcrumbHtml}</div>
      <h1 class="pdf-title">${escapeHtml(entry.title)}</h1>
      <div class="pdf-badges">
        <span class="pdf-badge">${escapeHtml(entry.kind)}</span>
        <span class="pdf-badge">${escapeHtml(entry.visibility)}</span>
      </div>
    </header>
    ${propsHtml}
    <main class="pdf-body">${bodyHtml}</main>
    ${mapHtml}
    ${relatedSection}
    <footer class="pdf-footer">
      <span>Atlas Wiki &middot; <a href="${selfUrl}">Open live entry</a></span>
      <span>Exported ${new Date().toLocaleDateString()}</span>
    </footer>
  `;

  printHtmlDocument(`${entry.title} - ${worldName}`, html);
}

export function exportJournalToPdf(params: {
  worldId: string;
  worldName: string;
  journal: Journal;
  entries: EntrySummary[];
}): void {
  const { worldId, worldName, journal, entries } = params;
  const titleLookup: Record<string, string> = {};
  for (const e of entries) titleLookup[e.id] = e.title;

  const rawBodyHtml = markdownToHtml(journal.content_md, titleLookup);
  const bodyHtml = absolutizeAssetUrls(convertWikiSpansToAnchors(rawBodyHtml, worldId));

  const mentionsHtml =
    journal.mentions && journal.mentions.length > 0
      ? `<section class="pdf-related"><h2>Linked Wiki Entries</h2>${renderEntryLinksGroup(
          'Mentioned Entries',
          worldId,
          journal.mentions
        )}</section>`
      : '';

  const selfUrl = escapeHtml(journalDeepLink(worldId, journal.id));
  const dateMeta = journal.in_world_date
    ? `${journal.in_world_date} · ${journal.real_date}`
    : journal.real_date;

  const html = `
    <header class="pdf-header">
      <div class="pdf-meta-top">${escapeHtml(worldName)} &middot; Session Journal &middot; ${escapeHtml(dateMeta)}</div>
      <h1 class="pdf-title">Session #${journal.session_num}: ${escapeHtml(journal.title)}</h1>
      <div class="pdf-badges">
        <span class="pdf-badge">Session #${journal.session_num}</span>
        <span class="pdf-badge">${escapeHtml(journal.visibility)}</span>
      </div>
    </header>
    <main class="pdf-body">${bodyHtml}</main>
    ${mentionsHtml}
    <footer class="pdf-footer">
      <span>Atlas Wiki &middot; <a href="${selfUrl}">Open live session</a></span>
      <span>Exported ${new Date().toLocaleDateString()}</span>
    </footer>
  `;

  printHtmlDocument(`Session ${journal.session_num} - ${journal.title}`, html);
}
