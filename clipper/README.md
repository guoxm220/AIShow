# AIShow Clipper

AIShow Clipper is a local-only Chromium extension. It extracts the readable page body with Defuddle, converts it to Markdown, adds source metadata, and hands the result to the AIShow desktop app through `aishow://clip`. No clipping content is sent to a server.

## How it works

The implementation follows the useful separation in the open-source [Obsidian Web Clipper](https://github.com/obsidianmd/obsidian-clipper): a browser content script reads the live page, [Defuddle](https://github.com/kepano/defuddle) removes navigation and other page chrome, a presentation layer prepares durable Markdown, and a desktop handoff saves the note.

```text
current page / selection
  → Defuddle readable-content extraction
  → Markdown + YAML source metadata
  → clipboard envelope with a one-time nonce
  → aishow://clip
  → validated rootId + relativePath write
  → local Clippings/*.md
```

The deep link contains only the nonce. The Markdown stays in the local clipboard, the desktop app verifies the envelope and HTTP(S) source, rejects paths outside a connected workspace, rejects symlink destinations, and never overwrites an existing clipping. Duplicate titles become `Title (2).md`, `Title (3).md`, and so on.

This first version intentionally implements the core capture path: intelligent article extraction, selection-first capture, editable title, source frontmatter, and local download fallback. Obsidian's template language, persistent highlights, Interpreter/LLM providers, and attachment downloading are not included.

## Build and install

```bash
npm run clipper:build
```

Then open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select `clipper/dist`.

The bundled AIShow app must be installed in `/Applications` once so macOS registers the `aishow://` URL scheme. In AIShow, open **网页剪藏** in the top toolbar and choose the local workspace and inbox folder.

If AIShow is unavailable, use **下载 .md** in the extension to save through the browser.
