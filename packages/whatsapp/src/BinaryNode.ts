/**
 * The XMPP-like stanza WhatsApp speaks ("WABinary"): a tag, string
 * attributes and optional content, which is either child nodes, text or
 * raw bytes. Plain data with helper functions, easy to serialise and compare.
 */
import { Option } from 'effect'
import { Hex } from 'effect/encoding'

export interface BinaryNode {
  readonly tag: string
  readonly attrs: Readonly<Record<string, string>>
  readonly content?: ReadonlyArray<BinaryNode> | string | Uint8Array | undefined
}

export type BinaryNodeContent = BinaryNode['content']

// `ignoreBOM` keeps a leading U+FEFF in the text, like Buffer#toString.
const textDecoder = new TextDecoder('utf-8', { ignoreBOM: true })

const definedEntries = (
  attrs: Record<string, string | undefined>,
): Array<[string, string]> =>
  Object.entries(attrs).flatMap(([key, value]): Array<[string, string]> =>
    value === undefined ? [] : [[key, value]],
  )

/**
 * Builds a node. Attributes whose value is `undefined` are dropped, which
 * lets callers pass optional values straight through.
 */
export const node = (
  tag: string,
  attrs: Record<string, string | undefined> = {},
  content?: BinaryNodeContent,
): BinaryNode => {
  const cleaned = Object.fromEntries(definedEntries(attrs))
  return content === undefined
    ? { tag, attrs: cleaned }
    : { tag, attrs: cleaned, content }
}

export const isNodeList = (
  content: BinaryNodeContent,
): content is ReadonlyArray<BinaryNode> => Array.isArray(content)

const NO_CHILDREN: ReadonlyArray<BinaryNode> = []

/** The child nodes of `node`; empty when its content is text or bytes. */
export const allChildren = (parent: BinaryNode): ReadonlyArray<BinaryNode> =>
  isNodeList(parent.content) ? parent.content : NO_CHILDREN

/** Every direct child with the given tag, in document order. */
export const children = (
  parent: BinaryNode | undefined,
  tag: string,
): ReadonlyArray<BinaryNode> =>
  parent === undefined
    ? NO_CHILDREN
    : allChildren(parent).filter(c => c.tag === tag)

/** The first direct child with the given tag. */
export const child = (
  parent: BinaryNode | undefined,
  tag: string,
): Option.Option<BinaryNode> =>
  parent === undefined
    ? Option.none()
    : Option.fromUndefinedOr(allChildren(parent).find(c => c.tag === tag))

/** The raw bytes of a child; `None` when the child holds text or children. */
export const childBytes = (
  parent: BinaryNode | undefined,
  tag: string,
): Option.Option<Uint8Array> =>
  Option.flatMap(child(parent, tag), c =>
    c.content instanceof Uint8Array ? Option.some(c.content) : Option.none(),
  )

/** A child's text; bytes are read as UTF-8. */
export const childString = (
  parent: BinaryNode | undefined,
  tag: string,
): Option.Option<string> =>
  Option.flatMap(child(parent, tag), c => {
    if (typeof c.content === 'string') return Option.some(c.content)
    if (c.content instanceof Uint8Array)
      return Option.some(textDecoder.decode(c.content))
    return Option.none()
  })

const readUInt = (
  bytes: Uint8Array,
  byteLength: number,
): Option.Option<number> => {
  if (bytes.length < byteLength) return Option.none()
  let value = 0
  for (let i = 0; i < byteLength; i++) value = value * 256 + (bytes[i] ?? 0)
  return Number.isSafeInteger(value) ? Option.some(value) : Option.none()
}

/**
 * The first `byteLength` bytes of a child read as a big-endian unsigned
 * integer. `None` when the child has fewer bytes or the value is not a safe
 * integer (it needs more than 53 bits).
 */
export const childUInt = (
  parent: BinaryNode | undefined,
  tag: string,
  byteLength: number,
): Option.Option<number> =>
  Option.flatMap(childBytes(parent, tag), bytes => readUInt(bytes, byteLength))

export interface NodeError {
  readonly code: number
  readonly text: string
}

/**
 * Reads the `<error code= text=/>` child of an IQ reply. A missing or
 * non-numeric `code` reads as 0 and a missing `text` as `Unknown error`.
 */
export const errorOf = (parent: BinaryNode): Option.Option<NodeError> =>
  Option.map(child(parent, 'error'), ({ attrs }) => {
    const code = Number.parseInt(attrs.code ?? '', 10)
    return {
      code: Number.isNaN(code) ? 0 : code,
      text: attrs.text || 'Unknown error',
    }
  })

const openTag = ({ tag, attrs }: BinaryNode): string => {
  const rendered = Object.entries(attrs).map(([k, v]) => ` ${k}='${v}'`)
  return `<${tag}${rendered.join('')}`
}

const renderLines = (n: BinaryNode, depth: number): Array<string> => {
  const pad = '\t'.repeat(depth)
  const { content } = n
  if (content === undefined) return [`${pad}${openTag(n)}/>`]
  const body = isNodeList(content)
    ? content.flatMap(c => renderLines(c, depth + 1))
    : [`${pad}\t${typeof content === 'string' ? content : Hex.encode(content)}`]
  return [`${pad}${openTag(n)}>`, ...body, `${pad}</${n.tag}>`]
}

/**
 * A readable dump for logs and test failures: attributes as `k='v'`, text
 * indented under its tag and bytes as hex. Not meant to be parsed.
 */
export const toXml = (n: BinaryNode): string => renderLines(n, 0).join('\n')
