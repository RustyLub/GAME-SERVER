import type { TextOverride } from "./siteContent";

const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "SELECT", "OPTION", "NOSCRIPT", "CODE"]);
const originals = new WeakMap<Text, string>();
let map = new Map<string, string>();
let observer: MutationObserver | null = null;
let busy = false;

const editable = (node: Text) => {
  const parent = node.parentElement;
  return !!parent && !SKIP.has(parent.tagName) && !parent.closest(".admin-page, .text-editor, [data-no-edit]");
};

export const originalText = (node: Text) => originals.get(node) ?? node.nodeValue ?? "";

function applyNode(node: Text) {
  if (!editable(node)) return;
  const current = node.nodeValue ?? "";
  const known = originals.get(node);
  // React replaced the text: the new value is the new original.
  const base = known !== undefined && map.get(known.trim()) === current.trim() && current.trim() !== known.trim() ? known : current;
  const key = base.trim();
  const replacement = key ? map.get(key) : undefined;
  if (replacement !== undefined) {
    originals.set(node, base);
    const lead = base.match(/^\s*/)?.[0] ?? "";
    const tail = base.match(/\s*$/)?.[0] ?? "";
    node.nodeValue = lead + replacement + tail;
  } else if (known !== undefined && known !== current) {
    originals.set(node, current);
  } else if (known !== undefined && known.trim() && !map.has(known.trim())) {
    node.nodeValue = known; // override was removed
    originals.delete(node);
  }
}

function applyAll() {
  if (typeof document === "undefined") return;
  busy = true;
  try {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) { applyNode(node as Text); node = walker.nextNode(); }
  } finally { busy = false; }
}

export function setTextOverrides(list: TextOverride[]) {
  if (typeof document === "undefined") return;
  map = new Map(list.map((item) => [item.from, item.to]));
  applyAll();
  if (!observer) {
    let queued = false;
    observer = new MutationObserver(() => {
      if (busy || queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; applyAll(); });
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  }
}
