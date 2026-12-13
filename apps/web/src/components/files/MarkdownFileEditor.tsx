import { Image } from "@tiptap/extension-image";
import { Slice } from "@tiptap/pm/model";
import {
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  useEditorState,
  type Editor,
  type NodeViewProps,
} from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { useGT } from "gt-react";
import {
  BoldIcon,
  ItalicIcon,
  StrikethroughIcon,
  CodeIcon,
  Heading2Icon,
  ListIcon,
  ListChecksIcon,
  QuoteIcon,
} from "lucide-react";
import { createContext, use, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { FileSurfaceAction } from "./fileSurfaceChrome";
import { FileMarkdownPreview } from "./FileMarkdownPreview";
import {
  changeFileSaveSession,
  useFileSaveSession,
  type FilePendingListener,
  type FileSaveTarget,
} from "./fileSaveSessions";
import { markdownExtensions, parseMarkdownDocument } from "./markdownDocument";
import { getProjectFileContents, setProjectFileQueryData } from "./projectFilesQueryState";
import { createPositionMemory, PreviewPositionKey } from "./previewPosition";

type FileLocation = Pick<
  ComponentProps<typeof FileMarkdownPreview>,
  "threadRef" | "cwd" | "relativePath" | "workspaceMutationId"
>;
const LocationContext = createContext<FileLocation | null>(null);
const scrollPositions = createPositionMemory<number>();

function DocumentImage({ node }: NodeViewProps) {
  const location = use(LocationContext);
  const { src, alt } = node.attrs;
  if (!location || typeof src !== "string") return null;
  const label = typeof alt === "string" ? alt.replace(/[[\]\\]/g, "\\$&") : "";
  const url = src.replaceAll(">", "%3E").replaceAll("<", "%3C");
  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      <FileMarkdownPreview
        {...location}
        text={`![${label}](<${url}>)`}
        className="inline [&>p]:inline"
      />
    </NodeViewWrapper>
  );
}

const extensions = [
  ...markdownExtensions,
  Image.extend({
    addNodeView: () => ReactNodeViewRenderer(DocumentImage, { as: "span" }),
  }).configure({ inline: true }),
];

function SelectionTools({ editor }: { editor: Editor }) {
  const gt = useGT();
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      strike: editor.isActive("strike"),
      code: editor.isActive("code"),
      heading: editor.isActive("heading", { level: 2 }),
      list: editor.isActive("bulletList"),
      task: editor.isActive("taskList"),
      quote: editor.isActive("blockquote"),
    }),
  });
  const actions = [
    {
      label: gt`Bold`,
      icon: BoldIcon,
      pressed: active.bold,
      run: () => editor.chain().focus().toggleBold().run(),
    },
    {
      label: gt`Italic`,
      icon: ItalicIcon,
      pressed: active.italic,
      run: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      label: gt`Strikethrough`,
      icon: StrikethroughIcon,
      pressed: active.strike,
      run: () => editor.chain().focus().toggleStrike().run(),
    },
    {
      label: gt`Inline code`,
      icon: CodeIcon,
      pressed: active.code,
      run: () => editor.chain().focus().toggleCode().run(),
    },
    {
      label: gt`Heading 2`,
      icon: Heading2Icon,
      pressed: active.heading,
      run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      label: gt`Bullet list`,
      icon: ListIcon,
      pressed: active.list,
      run: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      label: gt`Task list`,
      icon: ListChecksIcon,
      pressed: active.task,
      run: () => editor.chain().focus().toggleTaskList().run(),
    },
    {
      label: gt`Blockquote`,
      icon: QuoteIcon,
      pressed: active.quote,
      run: () => editor.chain().focus().toggleBlockquote().run(),
    },
  ];
  return (
    <BubbleMenu
      editor={editor}
      updateDelay={80}
      className="z-50 flex items-center gap-0.5 rounded-lg border bg-popover p-1 shadow-md"
    >
      {actions.map(({ label, icon: Icon, pressed, run }) => (
        <FileSurfaceAction key={label} label={label} pressed={pressed} onPress={run}>
          <Icon className="size-3.5" />
        </FileSurfaceAction>
      ))}
    </BubbleMenu>
  );
}

function DocumentBody({
  source,
  name,
  onEdit,
}: {
  source: string;
  name: string;
  onEdit: (text: string) => void;
}) {
  const [document] = useState(() => parseMarkdownDocument(source));
  const editor = useEditor({
    extensions,
    content: document.initial,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": name,
        "aria-multiline": "true",
        "data-workspace-focus-default": "",
        "data-file-content-focus": "",
        class:
          "chat-markdown markdown-file-editor mx-auto min-h-full max-w-4xl px-6 pt-7 pb-32 text-base leading-relaxed outline-none [overflow-wrap:anywhere]",
      },
      handlePaste(view, event) {
        const data = event.clipboardData;
        const { selection, schema, tr } = view.state;
        const { parent, depth } = selection.$from;
        if (
          !data ||
          data.types.includes("text/html") ||
          !selection.empty ||
          depth !== 1 ||
          parent.type.name !== "paragraph" ||
          parent.content.size
        )
          return false;
        const text = data.getData("text/plain");
        if (!/^(?:#{1,6} |[-*+] |\d+[.)] |> |```|~~~)/.test(text)) return false;
        const { initial } = parseMarkdownDocument(text);
        const blocks = schema.nodeFromJSON(initial).content;
        view.dispatch(tr.replaceSelection(new Slice(blocks, 0, 0)).scrollIntoView());
        return true;
      },
      handleDOMEvents: {
        copy: (view, event) => {
          const { selection, doc } = view.state;
          if (!event.clipboardData || selection.from > 1 || selection.to < doc.content.size - 1)
            return false;
          event.clipboardData.setData("text/plain", document.serialize(doc, doc));
          event.preventDefault();
          return true;
        },
      },
    },
    onUpdate: ({ editor, transaction }) =>
      onEdit(document.serialize(transaction.before, editor.state.doc)),
  });
  const position = use(PreviewPositionKey);
  const viewport = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restoring the viewport also needs a visible caret so focusing the editor doesn't jump back to the first line.
  useLayoutEffect(() => {
    const element = viewport.current;
    const top = scrollPositions.get(position);
    if (!element || !editor || !top) return;
    element.scrollTop = top;
    const caret = editor.view.posAtCoords({
      left: editor.view.dom.getBoundingClientRect().left + 28,
      top: element.getBoundingClientRect().top + 24,
    });
    if (caret) editor.commands.setTextSelection(caret.pos);
  }, [editor, position]);
  return (
    <div
      ref={viewport}
      className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto"
      onScroll={(event) => scrollPositions.set(position, event.currentTarget.scrollTop)}
    >
      <EditorContent editor={editor} className="h-full" />
      {editor && <SelectionTools editor={editor} />}
    </div>
  );
}

export default function MarkdownFileEditor({
  environmentId,
  contents,
  onPendingChange,
  ...location
}: FileLocation & FileSaveTarget & { contents: string; onPendingChange: FilePendingListener }) {
  const { cwd, relativePath } = location;
  const target = { environmentId, cwd, relativePath };
  useFileSaveSession(target, onPendingChange);
  return (
    <MarkdownDraftEditor
      {...location}
      contents={contents}
      onChange={(text, previous) => {
        const current = getProjectFileContents(environmentId, cwd, relativePath);
        if (current !== undefined && current !== previous) return false;
        setProjectFileQueryData(environmentId, cwd, relativePath, text);
        changeFileSaveSession(target, text);
      }}
    />
  );
}

export function MarkdownDraftEditor({
  contents,
  onChange,
  ...location
}: FileLocation & {
  contents: string;
  onChange: (text: string, previous: string) => false | void;
}) {
  const { relativePath } = location;
  const draft = useRef(contents);
  const [seed, setSeed] = useState({ source: contents, revision: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a disk reload replaces the document and its undo history, while save echoes retain the caret.
  useLayoutEffect(() => {
    if (draft.current === contents) return;
    draft.current = contents;
    setSeed((previous) => ({ source: contents, revision: previous.revision + 1 }));
  }, [contents]);
  return (
    <LocationContext value={location}>
      <DocumentBody
        key={seed.revision}
        source={seed.source}
        name={relativePath}
        onEdit={(text) => {
          if (text !== draft.current && onChange(text, draft.current) !== false)
            draft.current = text;
        }}
      />
    </LocationContext>
  );
}
