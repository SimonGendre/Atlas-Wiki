import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, Node, mergeAttributes, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Image from '@tiptap/extension-image';
import {
  Bold,
  Code,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
} from 'lucide-react';
import type { EntrySummary } from '../types';
import { htmlToMarkdown, markdownToHtml } from '../markdown';
import { api } from '../api';
import { useDialog } from './DialogProvider';

const WikiLinkNode = Node.create({
  name: 'wikiLink',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      entryId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-wikilink-id'),
        renderHTML: (attrs) => ({ 'data-wikilink-id': attrs.entryId }),
      },
      label: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-wikilink-label') || el.textContent,
        renderHTML: (attrs) => ({ 'data-wikilink-label': attrs.label }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-wikilink-id]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { class: 'wikilink-chip' }),
      node.attrs.label || node.attrs.entryId || 'Link',
    ];
  },
});

interface WikiEditorProps {
  docKey: string;
  worldId: string;
  value: string;
  entries: EntrySummary[];
  placeholder?: string;
  onChange: (markdown: string) => void;
  onNavigateEntry?: (entryId: string) => void;
}

export const WikiEditor: React.FC<WikiEditorProps> = ({
  docKey,
  worldId,
  value,
  entries,
  placeholder = 'Write lore, type [[ to link an entry, or use Markdown shortcuts...',
  onChange,
  onNavigateEntry,
}) => {
  const { notify } = useDialog();
  const [suggestQuery, setSuggestQuery] = useState<string | null>(null);
  const [suggestRange, setSuggestRange] = useState<{ from: number; to: number } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastEmittedRef = useRef<string>(value);

  const titleLookup = useMemo(() => {
    const map: Record<string, string> = {};
    for (const e of entries) map[e.id] = e.title;
    return map;
  }, [entries]);

  const suggestions = useMemo(() => {
    if (suggestQuery === null) return [];
    const q = suggestQuery.trim().toLowerCase();
    return entries
      .filter((e) => !q || e.title.toLowerCase().includes(q) || e.kind.toLowerCase().includes(q))
      .slice(0, 8);
  }, [entries, suggestQuery]);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Image,
      Placeholder.configure({ placeholder }),
      WikiLinkNode,
    ],
    content: markdownToHtml(value, titleLookup),
    onUpdate({ editor: ed }) {
      const md = htmlToMarkdown(ed.getHTML());
      lastEmittedRef.current = md;
      onChange(md);

      // Detect [[ trigger right before cursor
      const { from } = ed.state.selection;
      const textBefore = ed.state.doc.textBetween(Math.max(0, from - 60), from, '\n');
      const match = textBefore.match(/\[\[([^[\]\n]*)$/);
      if (match) {
        setSuggestQuery(match[1]);
        setSuggestRange({ from: from - match[0].length, to: from });
        setActiveIndex(0);
      } else {
        setSuggestQuery(null);
        setSuggestRange(null);
      }
    },
    editorProps: {
      transformPastedText(text) {
        return text.replace(/\u00A0/g, ' ');
      },
      transformPastedHTML(html) {
        return html.replace(/&nbsp;/gi, ' ').replace(/\u00A0/g, ' ');
      },
      handleClick(_view, _pos, event) {
        const target = event.target as HTMLElement | null;
        const linkEl = target?.closest?.('[data-wikilink-id]') as HTMLElement | null;
        if (linkEl && onNavigateEntry) {
          const entryId = linkEl.getAttribute('data-wikilink-id');
          if (entryId) {
            onNavigateEntry(entryId);
            return true;
          }
        }
        return false;
      },
    },
  });

  // Clear any open [[ autocomplete popover when switching documents
  useEffect(() => {
    setSuggestQuery(null);
    setSuggestRange(null);
    setActiveIndex(0);
  }, [docKey]);

  // Reset editor content only when switching document or external value changed
  useEffect(() => {
    if (!editor) return;
    if (value !== lastEmittedRef.current) {
      lastEmittedRef.current = value;
      editor.commands.setContent(markdownToHtml(value, titleLookup), false);
    }
  }, [docKey, value, editor, titleLookup]);

  const insertWikiLink = (entry: EntrySummary) => {
    if (!editor) return;
    const chain = editor.chain().focus();
    if (suggestRange) {
      chain.deleteRange(suggestRange);
    }
    chain
      .insertContent({
        type: 'wikiLink',
        attrs: { entryId: entry.id, label: entry.title },
      })
      .run();
    setSuggestQuery(null);
    setSuggestRange(null);
  };

  const handleImagePick = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file || !editor) return;
    setUploadingImage(true);
    try {
      const asset = await api.uploadAsset(worldId, file);
      editor.chain().focus().setImage({ src: asset.url, alt: file.name }).run();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Image upload failed', 'error');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleKeyDown = (ev: React.KeyboardEvent) => {
    if (suggestQuery === null || suggestions.length === 0) return;
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setActiveIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (ev.key === 'Enter' || ev.key === 'Tab') {
      ev.preventDefault();
      insertWikiLink(suggestions[activeIndex]);
    } else if (ev.key === 'Escape') {
      setSuggestQuery(null);
      setSuggestRange(null);
    }
  };

  if (!editor) return null;

  return (
    <div className="tiptap-shell" onKeyDown={handleKeyDown}>
      <div className="tiptap-toolbar">
        <button
          type="button"
          className={editor.isActive('heading', { level: 2 }) ? 'active' : ''}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          title="Section Heading (H2)"
        >
          <Heading2 size={14} />
        </button>
        <button
          type="button"
          className={editor.isActive('heading', { level: 3 }) ? 'active' : ''}
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          title="Subheading (H3)"
        >
          <Heading3 size={14} />
        </button>
        <button
          type="button"
          className={editor.isActive('bold') ? 'active' : ''}
          onClick={() => editor.chain().focus().toggleBold().run()}
          title="Bold"
        >
          <Bold size={14} />
        </button>
        <button
          type="button"
          className={editor.isActive('italic') ? 'active' : ''}
          onClick={() => editor.chain().focus().toggleItalic().run()}
          title="Italic"
        >
          <Italic size={14} />
        </button>
        <button
          type="button"
          className={editor.isActive('bulletList') ? 'active' : ''}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          title="Bullet List"
        >
          <List size={14} />
        </button>
        <button
          type="button"
          className={editor.isActive('orderedList') ? 'active' : ''}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          title="Numbered List"
        >
          <ListOrdered size={14} />
        </button>
        <button
          type="button"
          className={editor.isActive('blockquote') ? 'active' : ''}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          title="Callout / Quote"
        >
          <Quote size={14} />
        </button>
        <button
          type="button"
          className={editor.isActive('codeBlock') ? 'active' : ''}
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          title="Code Block"
        >
          <Code size={14} />
        </button>
        <button
          type="button"
          onClick={() => {
            editor.chain().focus().insertContent('[[').run();
            const { from } = editor.state.selection;
            setSuggestQuery('');
            setSuggestRange({ from: from - 2, to: from });
          }}
          title="Insert [[ Wikilink"
        >
          <Link2 size={14} /> Link
        </button>
        <button
          type="button"
          disabled={uploadingImage}
          onClick={() => fileInputRef.current?.click()}
          title="Insert Inline Image"
        >
          <ImagePlus size={14} /> {uploadingImage ? 'Uploading...' : 'Image'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleImagePick}
        />
      </div>

      <EditorContent editor={editor} />

      {suggestQuery !== null && (
        <div className="wiki-suggest-popover">
          <div className="muted" style={{ fontSize: 11, padding: '2px 8px 6px' }}>
            Link entry matching “{suggestQuery}”
          </div>
          {suggestions.length === 0 ? (
            <div className="muted" style={{ padding: '8px' }}>
              No matching entries in this world.
            </div>
          ) : (
            suggestions.map((entry, idx) => (
              <button
                key={entry.id}
                type="button"
                className={`wiki-suggest-item ${idx === activeIndex ? 'active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertWikiLink(entry);
                }}
              >
                <span>{entry.title}</span>
                <span className={`kind-badge kind-${entry.kind}`}>{entry.kind}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
};
