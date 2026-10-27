# Typography

Headings, paragraphs, lists, quotes and inline code for page copy.

Typography is a set of class strings, not a component: shadcn publishes its typography guide as plain Tailwind classes, and so does Whatsabi. Reach for it when you write copy around the components, such as a settings page, a release note or an empty state. Components keep their own text sizes (Mira runs on `text-xs/relaxed`), so never use these inside a button or a menu.

## Examples

A page opening is a heading, a lead paragraph and a body paragraph. The lead is larger and muted, the body keeps a 28px line height.

::Demo{name="basic"}

The four heading classes step down from `text-4xl` to `text-xl`. `h2` is the only one with a rule under it, which is why a page rarely needs more than two levels.

::Demo{name="headings"}

Body text pairs a paragraph with a quote, a bulleted list and inline code. Each class carries its own spacing, so neighbours need no margin utilities.

::Demo{name="text"}

For short lines next to a component, use the three small styles: `large` for a name, `small` for a caption, `muted` for secondary copy.

::Demo{name="emphasis"}

Put together, a release note reads like product copy. This one keeps its own state: the button flips the badge between New and Read.

::Demo{name="release-notes"}

## Usage

Each export is a class string. Put it on the matching element and keep the element semantic: a `h2` for a section title, a `p` for a paragraph, a `ul` with `li` children for a list.

```ts
import { Typography } from '@whatsabi/ui'

// in a Foldkit view
h.article(
  [h.Class('w-full max-w-prose')],
  [
    h.h1([h.Class(Typography.h1)], ['Your chats, one place']),
    h.p([h.Class(Typography.lead)], ['Whatsabi answers for you.']),
    h.p(
      [h.Class(Typography.p)],
      [
        'Replies are drafted with ',
        h.code([h.Class(Typography.inlineCode)], ['gemma-3-1b']),
        '.',
      ],
    ),
  ],
)
```

Merge a class of your own with `cn`, which resolves Tailwind conflicts and puts yours last:

```ts
h.p([h.Class(cn(Typography.muted, 'text-center'))], ['Messages are encrypted.'])
```

## Styling hooks

Typography sets no `data-*` hooks: it is not a Foldkit component and holds no state. Its only variants are the class strings below, and the dark theme follows the tokens (`text-muted-foreground`, `bg-muted`).

| Export       | Element      | Look                                                       |
| ------------ | ------------ | ---------------------------------------------------------- |
| `h1`         | `h1`         | `text-4xl font-extrabold tracking-tight text-balance`      |
| `h2`         | `h2`         | `text-3xl font-semibold` with a `border-b pb-2` rule       |
| `h3`         | `h3`         | `text-2xl font-semibold tracking-tight`                    |
| `h4`         | `h4`         | `text-xl font-semibold tracking-tight`                     |
| `p`          | `p`          | `leading-7`, with `mt-6` between paragraphs                |
| `blockquote` | `blockquote` | `border-l-2 pl-6 italic` with `mt-6`                       |
| `list`       | `ul`         | `ml-6 list-disc` with `mt-2` between items                 |
| `inlineCode` | `code`       | `bg-muted font-mono text-sm font-semibold` in a small pill |
| `lead`       | `p`          | `text-xl text-muted-foreground`                            |
| `large`      | `div`        | `text-lg font-semibold`                                    |
| `small`      | `p`          | `text-sm leading-none font-medium`                         |
| `muted`      | `p`          | `text-sm text-muted-foreground`                            |

## API

Typography exports class strings only, so there is no config. Every export is a `string`.

| Name         | Type     | Default | Description                                              |
| ------------ | -------- | ------- | -------------------------------------------------------- |
| `h1`         | `string` | -       | Page title.                                              |
| `h2`         | `string` | -       | Section title, with a rule underneath.                   |
| `h3`         | `string` | -       | Subsection title.                                        |
| `h4`         | `string` | -       | Minor title.                                             |
| `p`          | `string` | -       | Paragraph; adds top margin to every paragraph but first. |
| `blockquote` | `string` | -       | Quoted text with a leading rule.                         |
| `list`       | `string` | -       | Bulleted list; put it on the `ul`.                       |
| `inlineCode` | `string` | -       | A code fragment inside a sentence.                       |
| `lead`       | `string` | -       | Introductory paragraph.                                  |
| `large`      | `string` | -       | A name or a figure that needs weight.                    |
| `small`      | `string` | -       | A caption or a label.                                    |
| `muted`      | `string` | -       | Secondary copy.                                          |

## Accessibility

The classes change appearance only, so the element you choose carries the meaning. Use `h1` once per page and do not skip levels to get a smaller size; pick `h4` or `large` for the look instead. A quote belongs in a `blockquote`, a list in a `ul` or `ol` with `li` children, and inline code in a `code` element. Text sits on the theme tokens, which keep their contrast in both themes.

::Source
