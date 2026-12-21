import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
};

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|bmp|avif)$/i;
const handledPasteEvents = new WeakSet<Event>();

function isImageFile(file: File, itemType = ''): boolean {
  const mime = (itemType || file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return IMAGE_EXT_RE.test(file.name || '');
}

function normalizeImageFile(file: File): { uploadFile: File; alt: string } {
  const rawName = (file.name || '').trim();
  const isGenericName = !rawName || /^(image|blob|pasted-image)(\.[a-z0-9]+)?$/i.test(rawName);
  const mime = file.type || 'image/png';
  const ext = MIME_TO_EXT[mime] || '.png';
  const uploadFile = rawName
    ? file
    : new File([file], `pasted-image${ext}`, { type: mime });

  const alt = isGenericName
    ? 'Pasted image'
    : rawName.replace(/[[\]()]/g, '').trim() || 'Image';

  return { uploadFile, alt };
}

function dataUrlToFile(dataUrl: string, index: number): File | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  try {
    const mime = match[1].toLowerCase();
    const binary = window.atob(match[2].replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const ext = MIME_TO_EXT[mime] || '.png';
    return new File([bytes], `pasted-image-${index + 1}${ext}`, { type: mime });
  } catch {
    return null;
  }
}

function extractBase64ImagesFromHtml(html: string): File[] {
  if (!html || !html.includes('data:image/')) return [];
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const textOutsideImages = (doc.body.textContent || '').trim();
    if (textOutsideImages.length > 0) return [];

    const imgs = Array.from(doc.body.querySelectorAll('img[src^="data:image/"]'));
    const files: File[] = [];
    imgs.forEach((img, idx) => {
      const src = img.getAttribute('src') || '';
      const f = dataUrlToFile(src, idx);
      if (f) files.push(f);
    });
    return files;
  } catch {
    return [];
  }
}

function htmlHasRichNonImageText(html: string): boolean {
  if (!html) return false;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    return (doc.body.textContent || '').trim().length > 0;
  } catch {
    return false;
  }
}

function extractImageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const images: File[] = [];

  if (data.items && data.items.length > 0) {
    for (const item of Array.from(data.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f && isImageFile(f, item.type)) {
          images.push(f);
        }
      }
    }
  }

  if (images.length === 0 && data.files && data.files.length > 0) {
    for (const f of Array.from(data.files)) {
      if (isImageFile(f)) {
        images.push(f);
      }
    }
  }

  return images;
}

function shouldPreferTextPaste(data: DataTransfer, images: File[]): boolean {
  const plainText = (data.getData('text/plain') || '').trim();
  if (!plainText) return false;

  // Filenames, local file paths, or URLs alongside an image file mean the user copied an image
  const looksLikeUrl = /^(?:https?|file):\/\/\S+$/i.test(plainText);
  const looksLikePath = /^(?:[a-zA-Z]:\\|\\\\|\/).+\.[a-z0-9]{2,5}$/i.test(plainText);
  const matchesImageName = images.some((f) => f.name && f.name === plainText);
  if (looksLikeUrl || looksLikePath || matchesImageName) {
    return false;
  }

  // Only prefer text paste if the clipboard also carries rich text HTML (e.g. Excel/Word selection)
  const html = data.getData('text/html') || '';
  return htmlHasRichNonImageText(html);
}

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
  placeholder = 'Write lore, type [[ to link an entry, or paste screenshots directly...',
  onChange,
  onNavigateEntry,
}) => {
  const { notify } = useDialog();
  const [suggestQuery, setSuggestQuery] = useState<string | null>(null);
  const [suggestRange, setSuggestRange] = useState<{ from: number; to: number } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [dragOverImage, setDragOverImage] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastEmittedRef = useRef<string>(value);
  const worldIdRef = useRef<string>(worldId);
  worldIdRef.current = worldId;
  const docKeyRef = useRef<string>(docKey);
  docKeyRef.current = docKey;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const onNavigateEntryRef = useRef(onNavigateEntry);
  onNavigateEntryRef.current = onNavigateEntry;
  const uploadImagesRef = useRef<(files: File[], insertPos?: number) => Promise<void>>(
    async () => {}
  );
  const handleClipboardPasteRef = useRef<(event: ClipboardEvent) => boolean>(() => false);

  const uploadingImage = uploadingCount > 0;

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
      handleDOMEvents: {
        paste(_view, event) {
          return handleClipboardPasteRef.current(event);
        },
      },
      handleDrop(view, event, _slice, moved) {
        setDragOverImage(false);
        if (moved) return false;
        const images = extractImageFiles(event.dataTransfer);
        if (images.length === 0) return false;

        event.preventDefault();
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        void uploadImagesRef.current(images, coords?.pos);
        return true;
      },
      handleClick(_view, _pos, event) {
        const target = event.target as HTMLElement | null;
        const linkEl = target?.closest?.('[data-wikilink-id]') as HTMLElement | null;
        if (linkEl && onNavigateEntryRef.current) {
          const entryId = linkEl.getAttribute('data-wikilink-id');
          if (entryId) {
            onNavigateEntryRef.current(entryId);
            return true;
          }
        }
        return false;
      },
    },
  });

  const uploadAndInsertImages = useCallback(
    async (files: File[], insertPos?: number) => {
      if (!editor || files.length === 0) return;
      const targetWorldId = worldIdRef.current;
      const targetDocKey = docKeyRef.current;
      if (!targetWorldId) return;

      // Immediately snapshot bytes while DataTransfer / clipboard blobs are still active
      const preparedPromises = files.map(async (rawFile) => {
        const { uploadFile, alt } = normalizeImageFile(rawFile);
        const buf = await uploadFile.arrayBuffer();
        const cloned = new File([buf], uploadFile.name, {
          type: uploadFile.type || 'image/png',
        });
        return { file: cloned, alt };
      });

      setUploadingCount((c) => c + files.length);
      try {
        const prepared = await Promise.all(preparedPromises);
        const uploaded: Array<{ src: string; alt: string }> = [];
        for (const item of prepared) {
          try {
            const asset = await api.uploadAsset(targetWorldId, item.file);
            uploaded.push({ src: asset.url, alt: item.alt });
          } catch (err) {
            notifyRef.current(
              err instanceof Error ? err.message : 'Image upload failed',
              'error'
            );
          }
        }

        if (uploaded.length === 0 || editor.isDestroyed || docKeyRef.current !== targetDocKey) {
          return;
        }

        const chain = editor.chain().focus();
        if (typeof insertPos === 'number') {
          const safePos = Math.max(0, Math.min(insertPos, editor.state.doc.content.size));
          chain.setTextSelection(safePos);
        }
        chain
          .insertContent(
            uploaded.map((img) => ({
              type: 'image',
              attrs: { src: img.src, alt: img.alt },
            }))
          )
          .run();
      } catch (err) {
        notifyRef.current(
          err instanceof Error ? err.message : 'Failed to read pasted image',
          'error'
        );
      } finally {
        setUploadingCount((c) => Math.max(0, c - files.length));
      }
    },
    [editor]
  );

  uploadImagesRef.current = uploadAndInsertImages;

  const handleClipboardPaste = useCallback(
    (event: ClipboardEvent): boolean => {
      if (handledPasteEvents.has(event) || event.defaultPrevented) {
        return false;
      }
      const clipboard = event.clipboardData;
      if (!clipboard) return false;

      let images = extractImageFiles(clipboard);
      if (images.length > 0 && shouldPreferTextPaste(clipboard, images)) {
        return false;
      }

      if (images.length === 0) {
        images = extractBase64ImagesFromHtml(clipboard.getData('text/html') || '');
      }

      if (images.length === 0) return false;

      handledPasteEvents.add(event);
      event.preventDefault();
      event.stopPropagation();
      void uploadAndInsertImages(images);
      return true;
    },
    [uploadAndInsertImages]
  );

  handleClipboardPasteRef.current = handleClipboardPaste;

  // Catch screenshot/image pastes anywhere in the editor workspace even when .ProseMirror is not yet focused
  useEffect(() => {
    if (!editor) return;

    const onWindowPaste = (event: ClipboardEvent) => {
      if (handledPasteEvents.has(event) || event.defaultPrevented) return;
      if (document.querySelector('.modal-backdrop')) return;

      const active = document.activeElement as HTMLElement | null;
      const isTextControl =
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          (active.isContentEditable && !editor.view.dom.contains(active)));

      if (isTextControl) {
        // Still allow pasting screenshots if clipboard has no plain text (text inputs cannot accept images)
        const plain = (event.clipboardData?.getData('text/plain') || '').trim();
        if (plain) return;
      }

      handleClipboardPaste(event);
    };

    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [editor, handleClipboardPaste]);

  // Clear any open [[ autocomplete popover when switching documents
  useEffect(() => {
    setSuggestQuery(null);
    setSuggestRange(null);
    setActiveIndex(0);
    setDragOverImage(false);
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
    const files = Array.from(ev.target.files || []).filter((f) => isImageFile(f));
    ev.target.value = '';
    if (files.length === 0) return;
    await uploadAndInsertImages(files);
  };

  const handleDragOver = (ev: React.DragEvent) => {
    if (Array.from(ev.dataTransfer.types || []).includes('Files')) {
      ev.preventDefault();
      if (!dragOverImage) setDragOverImage(true);
    }
  };

  const handleDragLeave = (ev: React.DragEvent) => {
    if (ev.currentTarget.contains(ev.relatedTarget as globalThis.Node | null)) return;
    setDragOverImage(false);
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
    <div
      className={`tiptap-shell ${dragOverImage ? 'drag-over-image' : ''}`}
      onKeyDown={handleKeyDown}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={() => setDragOverImage(false)}
    >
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
          title="Insert Inline Image (or paste a screenshot directly with Ctrl/Cmd+V)"
        >
          <ImagePlus size={14} /> {uploadingImage ? 'Uploading...' : 'Image'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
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
                onPointerDown={(e) => {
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
