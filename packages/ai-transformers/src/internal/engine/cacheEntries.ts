import type { TransformersConfigService } from '../../TransformersConfig'

/**
 * Pure parsing of the Cache API entries Transformers.js writes. A model file
 * is stored under its remote URL,
 * `${remoteHost}${remotePathTemplate}${file}` with `{model}` and
 * `{revision}` substituted, so the model id and the path inside the
 * repository can be read back out of the key, and the size out of the cached
 * response's `content-length`.
 *
 * @module
 */

/** The model id and repository path a cache key names. */
export interface ParsedKey {
  readonly modelId: string
  readonly file: string
}

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `remoteHost` and the path template joined the way Transformers.js joins them. */
const keyPrefix = (config: TransformersConfigService): string =>
  `${config.remoteHost.replace(/\/$/, '')}/${config.remotePathTemplate
    .replace(/^\//, '')
    .replace(/\/$/, '')}/`

/**
 * Matches `${remoteHost}${remotePathTemplate}${file}` with `{model}` and
 * `{revision}` captured; `undefined` when the template names no model, in
 * which case no key can be attributed to one. The model id runs up to the
 * first occurrence of what follows `{model}` in the template (`/resolve/` by
 * default), so a template must put a literal after `{model}` for ids with
 * slashes to be read whole.
 */
export const keyPattern = (
  config: TransformersConfigService,
): RegExp | undefined => {
  const prefix = keyPrefix(config)
  if (!prefix.includes('{model}')) return undefined
  const source = escapeRegExp(prefix)
    .replace(escapeRegExp('{model}'), '(?<model>.+?)')
    .replaceAll(escapeRegExp('{revision}'), '[^/]+')
  return new RegExp(`^${source}(?<file>.+)$`)
}

const decode = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The model and file a key names; `undefined` for keys that are not model files. */
export const parseKey = (
  pattern: RegExp | undefined,
  url: string,
): ParsedKey | undefined => {
  const groups = pattern?.exec(url)?.groups
  const modelId = groups?.['model']
  const file = groups?.['file']
  return modelId === undefined || file === undefined
    ? undefined
    : { modelId: decode(modelId), file: decode(file) }
}

/** The byte size a cached response declares; `undefined` when it does not, or not as a whole number. */
export const contentLength = (
  response: Response | undefined,
): number | undefined => {
  const header = response?.headers.get('content-length')
  const size =
    header === null || header === undefined ? Number.NaN : Number(header)
  return Number.isInteger(size) && size >= 0 ? size : undefined
}
