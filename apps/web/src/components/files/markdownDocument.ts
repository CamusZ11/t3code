import { getSchema, Node, type JSONContent } from "@tiptap/core";
import { CodeBlock } from "@tiptap/extension-code-block";
import { Image } from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import type { Node as DocumentNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { Lexer } from "marked";

// Keep unrecognized blocks editable as literal text instead of importing file HTML into the DOM.
const LiteralBlock = Node.create({
  name: "literalMarkdown",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  renderHTML: () => ["pre", { "data-literal-markdown": "" }, 0],
  renderMarkdown: (node) => node.content?.map((child) => child.text).join("") ?? "",
});

export const markdownExtensions = [
  StarterKit.configure({
    link: { openOnClick: false, autolink: false },
    codeBlock: false,
    underline: false,
    trailingNode: false,
  }),
  CodeBlock.extend({
    renderMarkdown(node) {
      const text = node.content?.map((child) => child.text).join("") ?? "";
      let size = 3;
      for (const match of text.matchAll(/`{3,}/g)) size = Math.max(size, match[0].length + 1);
      const fence = "`".repeat(size);
      return [fence + (node.attrs?.language ?? ""), text, fence].join("\n");
    },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit,
  LiteralBlock,
];

const extensions = [...markdownExtensions, Image.configure({ inline: true })];
const manager = new MarkdownManager({ extensions });
const schema = getSchema(extensions);

function literal(text: string): JSONContent {
  return { type: "literalMarkdown", content: text ? [{ type: "text", text }] : [] };
}

function parseBlock(raw: string, type: string, hasDefinitions: boolean): JSONContent {
  // Parsing blocks independently cannot resolve references defined in other blocks.
  if (
    type === "def" ||
    type === "html" ||
    (type !== "code" &&
      (/<\/?[a-z!][^>]*>/i.test(raw) ||
        /\]\[|\]:|\[\^|\[\[/.test(raw) ||
        (hasDefinitions && /\[[^\]\n]+\](?!\()/.test(raw))))
  ) {
    return literal(raw);
  }
  try {
    const blocks = manager.parse(raw).content;
    if (!blocks || blocks.length !== 1) return literal(raw);
    const block = blocks[0]!;
    const result = block.type === "image" ? { type: "paragraph", content: [block] } : block;
    schema.nodeFromJSON({ type: "doc", content: [result] }).check();
    return result;
  } catch {
    return literal(raw);
  }
}

interface OriginalBlock {
  readonly source: string;
  readonly gap: string;
}

export function parseMarkdownDocument(source: string) {
  const eol = source.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  const masked = maskMarkdownFrontmatter(source);
  const onlyFrontmatter = masked !== source && !masked.trim();
  const start = onlyFrontmatter
    ? source.length
    : (masked.match(/^(?:[ \t]*[\r\n])+|^\uFEFF/)?.[0].length ?? 0);
  const prefix = source.slice(0, start);
  const body = source.slice(start);
  const normalized = body.replace(/\r\n?/g, "\n");
  const content: JSONContent[] = [];
  const original: OriginalBlock[] = [];
  let offset = 0;
  let gap = "";
  // Marked measures offsets in LF text. Retain the original bytes, including mixed line endings.
  const crlf = Array.from(body.matchAll(/\r\n/g), (match, index) => match.index - index);
  let extra = 0;
  function take(length: number) {
    const from = offset + extra;
    offset += length;
    while (extra < crlf.length && crlf[extra]! < offset) extra++;
    return body.slice(from, offset + extra);
  }

  const tokens = Lexer.lex(normalized, { gfm: true });
  const hasDefinitions = Object.keys(tokens.links).length > 0;
  for (const token of tokens) {
    if (!normalized.startsWith(token.raw, offset)) break;
    const raw = token.raw.replace(/\n+$/, "");
    if (token.type === "space" || !raw) {
      gap += take(token.raw.length);
      continue;
    }
    content.push(parseBlock(raw, token.type, hasDefinitions));
    original.push({ source: take(raw.length), gap });
    gap = take(token.raw.length - raw.length);
  }
  if (offset < normalized.length) {
    content.push(literal(normalized.slice(offset)));
    original.push({ source: take(normalized.length - offset), gap });
    gap = "";
  }
  if (!content.length) content.push({ type: "paragraph" });

  const initial = { type: "doc", content };
  let baseline: DocumentNode | undefined;
  const saved = new WeakMap<DocumentNode, number>();
  function serialize(before: DocumentNode, doc: DocumentNode) {
    if (!baseline) {
      baseline = before;
      before.forEach((node, _, index) => {
        if (original[index]) saved.set(node, index);
      });
    }
    if (doc.eq(baseline)) return source;
    let result = prefix;
    if (onlyFrontmatter && !/[\r\n]$/.test(prefix)) result += eol + eol;
    let previousIndex: number | undefined;
    doc.forEach((node, _, index) => {
      const unchanged =
        saved.get(node) ?? (baseline?.maybeChild(index)?.eq(node) ? index : undefined);
      const prior = unchanged !== undefined ? original[unchanged] : undefined;
      const position = unchanged ?? (doc.childCount === original.length ? index : undefined);
      const sameType = position !== undefined && node.type.name === content[position]?.type;
      if (index > 0) {
        const adjacent = sameType && previousIndex === position - 1;
        result += (adjacent && original[position]?.gap) || eol + eol;
      }
      previousIndex = sameType ? position : undefined;
      if (prior) {
        result += prior.source;
      } else {
        const text =
          node.type.name === "literalMarkdown"
            ? node.textContent
            : manager.serialize(node.toJSON()).replace(/^\n|\n$/g, "");
        result += text.replaceAll("\n", eol);
      }
    });
    return result + gap;
  }
  return { initial, serialize };
}
