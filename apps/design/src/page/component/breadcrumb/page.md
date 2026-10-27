# Breadcrumb

The path to the current page, as a trail of links. Foldkit UI has no Breadcrumb, so this one is built in `@whatsabi/ui` from presentational parts: a landmark, a list, items, links, the current page, separators and an ellipsis. It holds no state. Use it to show where a page sits in a hierarchy and to jump back up. For switching between siblings use Nav or Tabs.

## Examples

### Basic

Each ancestor is a `link` and the last item is the `page`. `separator` goes between items.

::Demo{name="basic"}

### Custom separator

A separator shows a chevron unless you give it `children`. The demo passes a slash. Separators are hidden from assistive technology either way.

::Demo{name="separator"}

### Collapsed trail

`ellipsis` stands in for the items a long trail leaves out. It is only an icon, so put it in a button when it should expand the trail, and give the button a label. Here the Model holds whether the trail is expanded.

::Demo{name="collapsed"}

### In a chat header

A trail into a conversation, with the chat's info button on the right.

::Demo{name="composed"}

## Usage

Build the trail from the parts. The demos collect the items in a list and let `Array.intersperse` put a separator between them.

```ts
Breadcrumb.view(
  {
    children: [
      Breadcrumb.list(
        {
          children: [
            Breadcrumb.item(
              {
                children: [
                  Breadcrumb.link({ href: '#chats', children: ['Chats'] }, h),
                ],
              },
              h,
            ),
            Breadcrumb.separator({}, h),
            Breadcrumb.item(
              { children: [Breadcrumb.page({ children: ['Ana Souza'] }, h)] },
              h,
            ),
          ],
        },
        h,
      ),
    ],
  },
  h,
)
```

To collapse a long trail, swap the hidden items for `Breadcrumb.ellipsis({}, h)` inside a button that dispatches your own Message, and put the items back when your Model says the trail is expanded.

## Styling hooks

Breadcrumb has no Foldkit state, so it has no state hooks. Each part carries a `data-slot` for selectors of your own.

| Part        | `data-slot`            | Look                                                              |
| ----------- | ---------------------- | ----------------------------------------------------------------- |
| `view`      | `breadcrumb`           | The `<nav>`.                                                      |
| `list`      | `breadcrumb-list`      | `flex flex-wrap items-center gap-1.5` in `text-muted-foreground`. |
| `item`      | `breadcrumb-item`      | `inline-flex items-center gap-1`.                                 |
| `link`      | `breadcrumb-link`      | Muted, and `hover:text-foreground` with a colour transition.      |
| `page`      | `breadcrumb-page`      | `text-foreground` at normal weight.                               |
| `separator` | `breadcrumb-separator` | A 14px chevron, or your children.                                 |
| `ellipsis`  | `breadcrumb-ellipsis`  | A 16px box holding the dots icon and an `sr-only` "More".         |

## API

Every part is `(config, h)` and takes an optional `className`, added after the defaults so it wins.

| Part        | Config                           | Description                                    |
| ----------- | -------------------------------- | ---------------------------------------------- |
| `view`      | `{ children, className? }`       | The landmark, `<nav aria-label="breadcrumb">`. |
| `list`      | `{ children, className? }`       | The `<ol>`.                                    |
| `item`      | `{ children, className? }`       | A `<li>` that holds a link or the page.        |
| `link`      | `{ href, children, className? }` | An anchor to an ancestor.                      |
| `page`      | `{ children, className? }`       | The current page, with `aria-current="page"`.  |
| `separator` | `{ children?, className? }`      | A `<li>` between items. Defaults to a chevron. |
| `ellipsis`  | `{ className? }`                 | A stand-in for hidden items.                   |

## Accessibility

The trail is a `<nav>` landmark labelled "breadcrumb", with an ordered list inside, so the trail reads as a list of places. The last item is marked `aria-current="page"` and is not a link. Separators and the ellipsis are `aria-hidden`, so a screen reader reads only the pages.

An ellipsis that opens the hidden items is a control, not a decoration: give its button an `aria-label` such as "Show all pages", because the icon itself is hidden from assistive technology.

::Source
