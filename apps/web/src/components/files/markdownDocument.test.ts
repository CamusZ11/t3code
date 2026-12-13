import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vite-plus/test";
import { markdownExtensions, parseMarkdownDocument } from "./markdownDocument";

function open(source: string) {
  const document = parseMarkdownDocument(source);
  const schema = getSchema(markdownExtensions);
  const doc = schema.nodeFromJSON(document.initial);
  const state = EditorState.create({ doc });
  return {
    state,
    save: (next: typeof doc) => document.serialize(doc, next),
    append: (text: string) =>
      document.serialize(doc, state.tr.insertText(text, doc.content.size - 1).doc),
  };
}

describe("Markdown document edits", () => {
  it.each(["---", "..."])("preserves frontmatter ending with %s at EOF", (marker) => {
    const source = "---\r\ntitle: Demo\r\n" + marker;
    const { state, append } = open(source);
    expect(state.doc.firstChild?.type.name).toBe("paragraph");
    expect(append("正文")).toBe(source + "\r\n\r\n正文");
  });

  it("retains untouched blocks, mixed line endings and the original text on undo", () => {
    const source =
      "\uFEFF---\r\ntitle: Test\r\n---\r\n\r\n## Demo\r\n\n* [X] Done\n* Regular\n\n| A | B |\n|---|---|\n| 1 | 2 |\n";
    const { state, save } = open(source);
    const changed = state.tr.insertText("!", 5).doc;
    expect(save(changed)).toBe(source.replace("Demo", "Demo!"));
    expect(save(state.doc)).toBe(source);
  });

  it.each([
    "See [docs][x].",
    "> [x]: https://example.org\n>\n> Quote",
    "Text[^note]",
    "<article>Hello</article>",
  ])("keeps unsupported syntax intact when editing %s", (source) => {
    expect(open(source).append("!")).toBe(source + "!");
  });

  it("keeps example fences inside code when edited", () => {
    const source = ["````md", "```js", "fn()", "```", "````"].join("\n");
    const result = open(source).append("!");
    expect(result).toBe(source.replace("```\n````", "```!\n````"));
    expect(open(result).state.doc.childCount).toBe(1);
  });

  it("separates adjacent paragraphs after removing a heading", () => {
    const { state, save } = open("# A\nplain");
    const result = save(state.tr.setBlockType(0, 2, state.schema.nodes.paragraph!).doc);
    expect(result).toBe("A\n\nplain");
    expect(open(result).state.doc.childCount).toBe(2);
  });

  it("keeps a new document editable and writes formatted Chinese text", () => {
    const { state, save } = open("");
    const tr = state.tr.insertText("正文").addMark(1, 3, state.schema.marks.bold!.create());
    expect(save(tr.doc)).toBe("**正文**");
  });
});
