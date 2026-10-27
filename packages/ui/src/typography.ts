/**
 * Typography: class strings for prose elements, from shadcn's typography
 * guide. Put them on the matching element:
 *
 *   h.h1([h.Class(Typography.h1)], ['Conversations'])
 *
 * Components set their own text sizes (Mira runs on `text-xs/relaxed`); these
 * are for page copy around them.
 */

export const h1 =
  'scroll-m-20 text-4xl font-extrabold tracking-tight text-balance'

export const h2 =
  'scroll-m-20 border-b pb-2 text-3xl font-semibold tracking-tight first:mt-0'

export const h3 = 'scroll-m-20 text-2xl font-semibold tracking-tight'

export const h4 = 'scroll-m-20 text-xl font-semibold tracking-tight'

export const p = 'leading-7 [&:not(:first-child)]:mt-6'

export const blockquote = 'mt-6 border-l-2 pl-6 italic'

export const list = 'my-6 ml-6 list-disc [&>li]:mt-2'

export const inlineCode =
  'relative rounded bg-muted px-[0.3rem] py-[0.2rem] font-mono text-sm font-semibold'

export const lead = 'text-xl text-muted-foreground'

export const large = 'text-lg font-semibold'

export const small = 'text-sm leading-none font-medium'

export const muted = 'text-sm text-muted-foreground'
