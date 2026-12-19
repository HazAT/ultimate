import type { Element, ElementContent, Nodes as HastNodes, Root } from 'hast'
import type { Code, Html, Nodes as MdastNodes } from 'mdast'
import { harden } from 'rehype-harden'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import remend from 'remend'
import { unified } from 'unified'
import { remarkMentions } from '../ai/mentions.ts'

export const incompleteLink = 'streamdown:incomplete-link'

const domClobbering = new Set<unknown>(['id', 'name'])
const footnoteIds: [string, RegExp, string] = ['id', /^user-content-/, 'footnote-label']

const schema = {
  ...defaultSchema,
  clobberPrefix: '',
  protocols: {
    ...defaultSchema.protocols,
    href: [...(defaultSchema.protocols?.href ?? []), 'tel', 'obsidian', 'streamdown'],
    src: [...(defaultSchema.protocols?.src ?? []), 'streamdown'],
  },
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code ?? []), 'metastring'],
    '*': [
      ...(defaultSchema.attributes?.['*'] ?? []).filter(
        (attribute) => !domClobbering.has(attribute),
      ),
      footnoteIds,
    ],
  },
}
const hardening = {
  allowedImagePrefixes: ['*'],
  allowedLinkPrefixes: ['*'],
  allowedProtocols: ['*'],
  defaultOrigin: undefined,
  allowDataImages: true,
}

const schemeless = (href: unknown): href is string =>
  typeof href === 'string' && href !== '' && !URL.canParse(href)

function hardenKeepingSchemelessLinks() {
  const hardenTree = harden(hardening)
  return (tree: Root) => {
    const schemelessLinks = new Map<Element, string>()
    const stack: HastNodes[] = [tree]
    while (stack.length > 0) {
      const node = stack.pop()!
      if (node.type === 'element' && node.tagName === 'a' && schemeless(node.properties.href)) {
        schemelessLinks.set(node, node.properties.href)
        node.properties.href = '#schemeless'
      }
      if ('children' in node)
        for (let index = node.children.length - 1; index >= 0; index--)
          stack.push(node.children[index])
    }
    hardenTree(tree)
    for (const [link, href] of schemelessLinks) link.properties.href = href
  }
}

type CompileContext = { stack: MdastNodes[] }
type FenceToken = { start: { line: number } }

function remarkClosedFences(this: ReturnType<typeof unified>) {
  const data = this.data() as { fromMarkdownExtensions?: unknown[] }
  ;(data.fromMarkdownExtensions ??= []).push({
    enter: {
      codeFencedFence(this: CompileContext, token: FenceToken) {
        const code = this.stack.findLast((node): node is Code => node.type === 'code')
        if (code)
          code.data = {
            ...code.data,
            fence: code.position!.start.line === token.start.line ? 'open' : 'closed',
          }
      },
    },
  })
}

declare module 'mdast' {
  interface CodeData {
    fence?: 'open' | 'closed'
  }
}

const markdownTree = unified().use(remarkParse).use(remarkGfm).use(remarkClosedFences)
const toHast = unified()
  .use(remarkMentions)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeSanitize, schema)
  .use(hardenKeepingSchemelessLinks)

const continuation = 'C1STREAMPROBE'

function stillExtends(markdown: string, start: number) {
  const lineStart = markdown.lastIndexOf('\n', start - 1) + 1
  const container = markdown
    .slice(lineStart, start)
    .replace(/\[\^(?:\\.|[^\]\\])+\]:[ \t]*/, '    ')
    .replace(/[-*+]|\d+[.)]/g, (marker) => ' '.repeat(marker.length))
  const probed = `${markdown}${markdown.endsWith('\n') ? container : ''}${continuation}`
  const fence = descendants(markdownTree.parse(probed)).find(
    (node) => node.type === 'code' && node.position!.start.offset === start,
  )
  return fence !== undefined && fence.position!.end.offset! >= probed.length
}

function descendants(node: MdastNodes): MdastNodes[] {
  const result: MdastNodes[] = []
  const stack: MdastNodes[] = []
  if ('children' in node)
    for (let index = node.children.length - 1; index >= 0; index--) stack.push(node.children[index])
  while (stack.length > 0) {
    const current = stack.pop()!
    result.push(current)
    if ('children' in current)
      for (let index = current.children.length - 1; index >= 0; index--)
        stack.push(current.children[index])
  }
  return result
}

const maxRawHtmlDepth = 64
const maxRawHtmlTags = 512
const maxRawHtmlAngles = 1024
const maxHastDepth = 64
const controlTag = /^ctrl\d+$/i
const tagPattern = /<(\/?)([A-Za-z][\w:-]*)[^>]*?(\/?)>/g

function neutralizeHtmlNode(parent: MdastNodes, index: number, node: Html) {
  if (!('children' in parent)) return
  if (
    parent.type === 'root' ||
    parent.type === 'blockquote' ||
    parent.type === 'listItem' ||
    parent.type === 'footnoteDefinition'
  )
    parent.children[index] = {
      type: 'paragraph',
      children: [{ type: 'text', value: node.value }],
    }
  else parent.children[index] = { type: 'text', value: node.value }
}

function guardRawHtml(root: MdastNodes, stripAll = false) {
  const entries: { parent: MdastNodes; index: number; node: Html }[] = []
  const stack: { parent: MdastNodes; index: number; node: MdastNodes }[] = []
  if ('children' in root)
    for (let index = root.children.length - 1; index >= 0; index--)
      stack.push({ parent: root, index, node: root.children[index] })
  while (stack.length > 0) {
    const entry = stack.pop()!
    if (entry.node.type === 'html')
      entries.push({ parent: entry.parent, index: entry.index, node: entry.node })
    else if ('children' in entry.node)
      for (let index = entry.node.children.length - 1; index >= 0; index--)
        stack.push({ parent: entry.node, index, node: entry.node.children[index] })
  }
  let depth = 0
  let tags = 0
  let angles = 0
  let overflow = stripAll
  for (const entry of entries) {
    if (overflow) continue
    const html = entry.node.value
    let hasControl = false
    for (let offset = 0; offset < html.length; offset++)
      if (html.charCodeAt(offset) === 60 && ++angles > maxRawHtmlAngles) {
        overflow = true
        break
      }
    if (overflow) continue
    for (const [, closing, name, selfClosing] of html.matchAll(tagPattern)) {
      const lowered = name.toLowerCase()
      if (controlTag.test(lowered)) {
        hasControl = true
        break
      }
      if (++tags > maxRawHtmlTags) {
        overflow = true
        break
      }
      if (!voidTags.has(lowered) && !selfClosing) {
        depth = Math.max(0, depth + (closing ? -1 : 1))
        if (depth > maxRawHtmlDepth) {
          overflow = true
          break
        }
      }
    }
    if (hasControl) neutralizeHtmlNode(entry.parent, entry.index, entry.node)
  }
  if (overflow)
    for (const entry of entries) neutralizeHtmlNode(entry.parent, entry.index, entry.node)
}

function flattenText(children: ElementContent[]): string {
  let text = ''
  const stack: ElementContent[] = []
  for (let index = children.length - 1; index >= 0; index--) stack.push(children[index])
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current.type === 'text') text += current.value
    else if (current.type === 'element')
      for (let index = current.children.length - 1; index >= 0; index--)
        stack.push(current.children[index])
  }
  return text
}

function capHastDepth(nodes: ElementContent[]): ElementContent[] {
  const stack: [ElementContent, number][] = []
  for (let index = nodes.length - 1; index >= 0; index--) stack.push([nodes[index], 1])
  while (stack.length > 0) {
    const [node, depth] = stack.pop()!
    if (node.type !== 'element' || node.children.length === 0) continue
    if (depth >= maxHastDepth) {
      const text = flattenText(node.children)
      node.children = text ? [{ type: 'text', value: text }] : []
    } else
      for (let index = node.children.length - 1; index >= 0; index--)
        stack.push([node.children[index], depth + 1])
  }
  return nodes
}

export function parse(markdown: string): { nodes: ElementContent[]; openFences: number[] } {
  const mdast = markdownTree.parse(markdown)
  const last = descendants(mdast).findLast((node): node is Code => node.type === 'code')
  const start = last?.position!.start.offset
  const openFences =
    start !== undefined && last?.data?.fence === 'open' && stillExtends(markdown, start)
      ? [start]
      : []
  guardRawHtml(mdast)
  let tree: Root
  try {
    tree = toHast.runSync(mdast, markdown)
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    try {
      const fallback = markdownTree.parse(markdown)
      guardRawHtml(fallback, true)
      tree = toHast.runSync(fallback, markdown)
    } catch (fallbackError) {
      if (!(fallbackError instanceof RangeError)) throw fallbackError
      return {
        nodes: [
          {
            type: 'element',
            tagName: 'p',
            properties: {},
            children: [{ type: 'text', value: markdown }],
          },
        ],
        openFences,
      }
    }
  }
  return {
    nodes: capHastDepth(tree.children.filter((node) => node.type !== 'doctype')),
    openFences,
  }
}

export const closeUnfinished = (markdown: string) => remend(markdown)

const voidTags = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
])
function openTags(html: string) {
  let open = 0
  for (const [, closing, name, selfClosing] of html.matchAll(tagPattern)) {
    const lowered = name.toLowerCase()
    if (!controlTag.test(lowered) && !voidTags.has(lowered) && !selfClosing)
      open += closing ? -1 : 1
  }
  return open
}

const endsAtBlankLine = /\n[ \t]*\n$/
const startsUnindented = /^[^\s]/

function split(markdown: string) {
  const tree = markdownTree.parse(markdown)
  const definesAcrossBlocks = descendants(tree).some(
    (node) => node.type === 'definition' || node.type === 'footnoteDefinition',
  )
  const starts = tree.children.map(
    (node) => markdown.lastIndexOf('\n', node.position!.start.offset! - 1) + 1,
  )
  const parts: Part[] = []
  let open = 0
  for (const [index, start] of starts.entries()) {
    const text = markdown.slice(index === 0 ? 0 : start, starts[index + 1] ?? markdown.length)
    const node = tree.children[index]
    const previous = parts.at(-1)
    const settled =
      previous !== undefined &&
      open === 0 &&
      endsAtBlankLine.test(previous.text) &&
      startsUnindented.test(text)
    if (previous === undefined || settled) parts.push({ text, list: node.type === 'list' })
    else parts[parts.length - 1] = { text: previous.text + text, list: node.type === 'list' }
    if (node.type === 'html') {
      open = Math.max(0, open + openTags(node.value))
      if (open > maxRawHtmlDepth) open = 0
    }
  }
  return { parts: parts.length ? parts : [{ text: markdown, list: false }], definesAcrossBlocks }
}

type Part = { text: string; list: boolean }

export function blockSplitterKeepingFinishedBlocks() {
  let kept: Part[] = []
  return (markdown: string) => {
    const prefix = kept.map((part) => part.text).join('')
    const grows = kept.length > 0 && markdown.startsWith(prefix)
    const rest = split(grows ? markdown.slice(prefix.length) : markdown)
    const parts = rest.definesAcrossBlocks
      ? [{ text: markdown, list: false }]
      : grows
        ? kept.concat(rest.parts)
        : rest.parts
    kept = parts.slice(0, -1)
    if (kept.at(-1)?.list) kept.pop()
    return parts.map((part) => part.text)
  }
}

export type { Element, ElementContent }
