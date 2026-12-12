import { memo, useEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Root, RootContent } from "mdast";
import { normalizeMarkdownForDisplay } from "./markdown";
import { safeMarkdownComponents, safeMarkdownUrlTransform } from "./markdownSafety";

// 仅把独立的换行标签转为 Markdown 换行，不开放任意 HTML。
function remarkLineBreaks() {
  return (root: Root) => {
    function visit(nodes: RootContent[]) {
      nodes.forEach((node, index) => {
        if (node.type === "html" && /^<br\s*\/?>$/i.test(node.value)) nodes[index] = { type:"break" };
        else if ("children" in node) visit(node.children);
      });
    }
    visit(root.children);
  };
}

function ScrollableTable(props: ComponentPropsWithoutRef<"table">) {
  const container = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = container.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWide(el.scrollWidth > el.clientWidth + 1));
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return <>
    {wide && <div className="report-table-hint">左右滑动查看完整表格</div>}
    <div ref={container} className="report-table-scroll" role="region" aria-label="报告表格" tabIndex={wide ? 0 : undefined}>
      <table {...props} />
    </div>
  </>;
}

const components: typeof safeMarkdownComponents = {
  ...safeMarkdownComponents,
  table: ({node: _node, ...props}) => <ScrollableTable {...props} />,
};

export const ReportMarkdown = memo(function ReportMarkdown({ source }: {source: string}) {
  return <ReactMarkdown remarkPlugins={[remarkGfm, remarkLineBreaks]} urlTransform={safeMarkdownUrlTransform}
    components={components}>{normalizeMarkdownForDisplay(source)}</ReactMarkdown>;
});
