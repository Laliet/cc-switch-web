import { useEffect, useRef } from "react";
import { Annotation, Transaction } from "@codemirror/state";
import {
  HighlightStyle,
  StreamLanguage,
  syntaxHighlighting,
} from "@codemirror/language";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import {
  highlightActiveLine,
  highlightActiveLineGutter,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { EditorView, minimalSetup } from "codemirror";

const formValueUpdate = Annotation.define<boolean>();

// TOML 模式负责语法高亮，配置校验和错误提示由供应商表单处理。
const tomlLanguage = StreamLanguage.define(toml);
const tomlHighlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.string, color: "var(--toml-string)" },
    { tag: tags.number, color: "var(--toml-number)" },
    { tag: [tags.atom, tags.bool], color: "var(--toml-atom)" },
    { tag: tags.comment, color: "hsl(var(--muted-foreground))" },
  ]),
);
// 颜色变量由页面主题提供，切换深浅色时无需重新创建编辑器。
const editorTheme = EditorView.theme({
  "&": {
    backgroundColor: "hsl(var(--background))",
    color: "hsl(var(--foreground))",
  },
  ".cm-scroller": {
    overflow: "visible",
    minHeight: "10rem",
    fontFamily: "var(--font-mono, monospace)",
    fontSize: "0.875rem",
    lineHeight: "1.5rem",
  },
  ".cm-content": { padding: "0.375rem 0" },
  ".cm-gutters": {
    backgroundColor: "hsl(var(--muted))",
    color: "hsl(var(--muted-foreground))",
    borderRight: "1px solid hsl(var(--border))",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 0.625rem" },
  ".cm-line": { padding: "0 0.625rem" },
  ".cm-activeLine, .cm-activeLineGutter": {
    backgroundColor: "hsl(var(--foreground) / 0.07)",
  },
  ".cm-cursor": { borderLeftColor: "hsl(var(--foreground))" },
});

// 跳过两端相同的文本，把中间差异表示为一次连续替换。
function findChangedRange(currentValue: string, nextValue: string) {
  let from = 0;
  let currentEnd = currentValue.length;
  let nextEnd = nextValue.length;

  while (
    from < currentEnd &&
    from < nextEnd &&
    currentValue[from] === nextValue[from]
  ) {
    from++;
  }
  while (
    currentEnd > from &&
    nextEnd > from &&
    currentValue[currentEnd - 1] === nextValue[nextEnd - 1]
  ) {
    currentEnd--;
    nextEnd--;
  }

  return { from, to: currentEnd, insert: nextValue.slice(from, nextEnd) };
}

export function CodexTomlEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);

  // 监听器通过 ref 调用最新的 onChange，避免回调变化时重建编辑器。
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!editorRef.current) return;
    const view = new EditorView({
      parent: editorRef.current,
      extensions: [
        minimalSetup,
        tomlLanguage,
        tomlHighlighting,
        editorTheme,
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          id: "codexConfig",
          "aria-labelledby": "codexConfigLabel",
          "aria-multiline": "true",
          spellcheck: "false",
          autocapitalize: "off",
          autocorrect: "off",
          "data-gramm": "false",
        }),
        EditorView.updateListener.of((update) => {
          // 表单回填只更新编辑器，避免通过 onChange 再写回表单。
          const hasEditorChange = update.transactions.some(
            (transaction) =>
              transaction.docChanged &&
              !transaction.annotation(formValueUpdate),
          );
          if (hasEditorChange) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    const currentValue = view.state.doc.toString();
    const nextValue = view.state.toText(value).toString();
    if (currentValue === nextValue) return;

    // 保留变更范围外的文本，让 CodeMirror 能映射已有的撤销记录。
    view.dispatch({
      changes: findChangedRange(currentValue, nextValue),
      annotations: [
        formValueUpdate.of(true),
        Transaction.addToHistory.of(false),
      ],
    });
  }, [value]);

  return (
    <div
      ref={editorRef}
      className="overflow-hidden rounded-lg border border-border-default focus-within:ring-2 focus-within:ring-ring/30 [--toml-string:#b91c1c] [--toml-number:#166534] [--toml-atom:#1e40af] dark:[--toml-string:#fca5a5] dark:[--toml-number:#86efac] dark:[--toml-atom:#bfdbfe]"
    />
  );
}
