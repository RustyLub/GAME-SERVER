import { useEffect, useRef, useState } from "react";
import { authedFetch } from "../lib/api";
import type { SiteContent, TextOverride } from "../lib/siteContent";
import { originalText, setTextOverrides } from "../lib/textOverrides";
import { sanitizeInputValue } from "../lib/inputValidation";

type Target = { node: Text; original: string; current: string; x: number; y: number };

function textAt(x: number, y: number): Text | null {
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const node = doc.caretPositionFromPoint?.(x, y)?.offsetNode ?? doc.caretRangeFromPoint?.(x, y)?.startContainer ?? null;
  return node && node.nodeType === Node.TEXT_NODE ? (node as Text) : null;
}

export default function TextEditor({ initial }: { initial: TextOverride[] }) {
  const [on, setOn] = useState(false);
  const [list, setList] = useState<TextOverride[]>(initial);
  const [target, setTarget] = useState<Target | null>(null);
  const [value, setValue] = useState("");
  const [status, setStatus] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setList(initial), [initial]);
  useEffect(() => {
    if (!on) return;
    document.body.classList.add("is-text-editing");
    const click = (event: MouseEvent) => {
      const element = event.target as Element;
      if (element.closest(".text-editor, .admin-page")) return;
      event.preventDefault(); event.stopPropagation();
      const node = textAt(event.clientX, event.clientY);
      if (!node?.nodeValue?.trim() || node.parentElement?.closest("textarea,input,script,style")) { setStatus("Здесь нет текста. Нажмите на надпись."); return; }
      const original = originalText(node).trim();
      setStatus(""); setValue(node.nodeValue.trim());
      setTarget({ node, original, current: node.nodeValue.trim(), x: event.clientX, y: event.clientY });
    };
    document.addEventListener("click", click, true);
    return () => { document.removeEventListener("click", click, true); document.body.classList.remove("is-text-editing"); };
  }, [on]);
  useEffect(() => { if (target) area.current?.focus(); }, [target]);

  async function persist(next: TextOverride[], message: string) {
    setStatus("Сохраняем…");
    try {
      const data = await authedFetch<{ content: SiteContent }>("/cms/content");
      const saved = await authedFetch<{ content: SiteContent }>("/cms/content", { method: "PUT", body: { ...data.content, texts: next } });
      setList(saved.content.texts ?? []); setTextOverrides(saved.content.texts ?? []);
      setStatus(message); setTarget(null);
    } catch { setStatus("Не удалось сохранить. Проверьте вход и попробуйте ещё раз."); }
  }
  const save = () => target && persist([...list.filter((item) => item.from !== target.original), ...(value.trim() && value.trim() !== target.original ? [{ from: target.original, to: value.trim() }] : [])], "Сохранено.");
  const reset = () => target && persist(list.filter((item) => item.from !== target.original), "Возвращён исходный текст.");

  return <div className="text-editor">
    <button type="button" className="btn btn-red text-editor-toggle" onClick={() => { setOn(!on); setTarget(null); setStatus(""); }}>{on ? "Готово" : "Править тексты"}</button>
    {on && !target && <p className="text-editor-hint">Нажмите на любой текст на странице. {status}</p>}
    {on && target && <div className="text-editor-box" role="dialog" aria-label="Редактирование текста">
      <textarea ref={area} value={value} onChange={(event) => setValue(sanitizeInputValue(event.target.value, 'multilineText'))} rows={Math.min(10, Math.max(3, Math.ceil(value.length / 50)))} maxLength={2000} />
      <p>Заменится этот текст везде, где он повторяется на сайте.</p>
      <div><button type="button" className="btn btn-red" onClick={() => void save()}>Сохранить</button>
        {list.some((item) => item.from === target.original) && <button type="button" className="btn btn-ghost" onClick={() => void reset()}>Вернуть исходный</button>}
        <button type="button" className="btn btn-ghost" onClick={() => setTarget(null)}>Отмена</button></div>
      {status && <p>{status}</p>}
    </div>}
  </div>;
}
