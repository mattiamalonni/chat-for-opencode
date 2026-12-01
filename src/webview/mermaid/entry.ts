/**
 * Separate bundle (`dist/mermaid.js`) for Mermaid diagrams. It is large, so the chat loads it only
 * when a reply contains a `mermaid` code block (see `../mermaid.ts`), and exposes it on `window`
 * because the chat bundle is an IIFE without code splitting.
 */
import mermaid from "mermaid";

(window as unknown as { __ocMermaid?: typeof mermaid }).__ocMermaid = mermaid;
