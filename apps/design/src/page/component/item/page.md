# Item

A list row with media, a title, a description and trailing actions.

Use an item for one row in a list of things you recognise: a contact, a device, a setting with a switch. It lays out a picture, two lines of text and a trailing action, and wraps onto extra lines when you add a header or a footer. For rows that share columns, use [Table](/components/table); for a long list, render the same rows inside [Virtual List](/components/virtual-list).

## Examples

An item is a row with a content block: a title and a description. The default variant has no border, so it sits quietly in a page.

::Demo{name="basic"}

There are three variants. `default` is borderless, `outline` adds a hairline, and `muted` fills the row with a wash.

::Demo{name="variants"}

The sizes change the padding. `default` and `sm` share the same spacing in Mira; `xs` tightens it for dense menus and also scales the media down.

::Demo{name="sizes"}

Media comes in three kinds: bare, an icon, and a rounded image. Actions sit at the end of the row, and a header and a footer span its full width.

::Demo{name="media"}

Give the item an `href` and it becomes a link that takes the hover background.

::Demo{name="link"}

Put together, a contact list is a group of outlined items with an avatar, a name, the last time you saw them and a Message button. The line under the list is a polite live region.

::Demo{name="contacts"}

## Usage

`Item.view` is the row; its children are the parts, built with the same builder. Give each row of a mapped list a `key` from a stable id, and set `isListItem` when the rows sit inside an `Item.group`, which has `role="list"`.

```ts
import { Array, Option } from 'effect'
import { Avatar, Button, Item } from '@whatsabi/ui'

// in a Foldkit view
Item.group(
  {
    children: Array.map(contacts, contact =>
      Item.view(
        {
          key: contact.name,
          variant: 'outline',
          isListItem: true,
          children: [
            Item.media(
              {
                children: [
                  Avatar.view(
                    {
                      alt: contact.name,
                      maybeSrc: Option.none(),
                      fallback: [initialsOf(contact.name)],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            Item.content(
              {
                children: [
                  Item.title({ children: [contact.name] }, h),
                  Item.description({ children: [contact.status] }, h),
                ],
              },
              h,
            ),
            Item.actions(
              {
                children: [
                  Button.view(
                    {
                      variant: 'outline',
                      size: 'sm',
                      onClick: Message.ClickedMessageContact({
                        name: contact.name,
                      }),
                      children: ['Message'],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
          ],
        },
        h,
      ),
    ),
  },
  h,
)
```

`Message.ClickedMessageContact` is the fact the update records. To draw another element like an item, put `Item.className({ variant, size })` on it; that is how Virtual List and Drag and Drop draw their rows.

## Styling hooks

Item is not a Foldkit component, so it sets its own hooks. The root carries `data-slot`, `data-variant` and `data-size`, and a `group/item` marker the parts read.

| Hook                                           | Set on            | What it changes                                                                                              |
| ---------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------ |
| `data-variant="default"`/`"outline"`/`"muted"` | the root          | `border-transparent`, `border-border`, or `border-transparent bg-muted/50`.                                  |
| `data-size="default"`/`"sm"`/`"xs"`            | the root          | The padding; `xs` also shrinks the image media to `size-6` and tightens the content gap.                     |
| `data-slot="item-description"`                 | the description   | Media in the same row moves down 2px and aligns to the top (`group-has-data-[slot=item-description]/item:`). |
| `data-slot="item-media"` and `data-variant`    | the media         | `icon` sizes the SVG to `size-4`; `image` makes a rounded `size-8` frame that crops the picture.             |
| `focus-visible:`                               | the keyboard      | A link row shows `border-ring` and a `ring-[3px] ring-ring/50`.                                              |
| `hover:bg-muted`                               | a row with `href` | The link takes the muted background on hover.                                                                |

## API

### Item.view

| Name         | Type                                | Default     | Description                                                |
| ------------ | ----------------------------------- | ----------- | ---------------------------------------------------------- |
| `children`   | `ReadonlyArray<Html \| string>`     | -           | The parts of the row.                                      |
| `variant`    | `'default' \| 'outline' \| 'muted'` | `'default'` | Border and background.                                     |
| `size`       | `'default' \| 'sm' \| 'xs'`         | `'default'` | Padding and media scale.                                   |
| `href`       | `string`                            | -           | Renders an `a` that takes the hover background.            |
| `isListItem` | `boolean`                           | `false`     | Sets `role="listitem"`; use it inside an `Item.group`.     |
| `key`        | `string`                            | -           | Keys the row when you map a list; use a stable id.         |
| `className`  | `string`                            | -           | Merged last, so it overrides a default class.              |
| `attributes` | `ReadonlyArray<Attribute<Message>>` | -           | Spread after the classes, so a handler or id you add wins. |

### Parts

Every part takes `{ children, className }` and the builder.

| Part               | Renders  | Notes                                                                       |
| ------------------ | -------- | --------------------------------------------------------------------------- |
| `Item.media`       | `div`    | Takes `variant`: `'default'`, `'icon'` or `'image'`.                        |
| `Item.content`     | `div`    | A flexible column; holds the title and the description.                     |
| `Item.title`       | `div`    | One line, `font-medium`.                                                    |
| `Item.description` | `p`      | Up to two lines, muted.                                                     |
| `Item.actions`     | `div`    | The trailing controls.                                                      |
| `Item.header`      | `div`    | A full-width line above the content.                                        |
| `Item.footer`      | `div`    | A full-width line below the content.                                        |
| `Item.group`       | `div`    | A `role="list"` column that spaces its rows.                                |
| `Item.separator`   | `div`    | A hairline between rows; takes `{ className }`.                             |
| `Item.className`   | `string` | `({ variant, size, isLink, className })`: the row look for another element. |

## Accessibility

A plain item is a `div` with no role. Inside an `Item.group` (`role="list"`) mark every row `isListItem` so the list has list items. A row with `href` is a real link and takes focus with a visible ring; give it text that says where it goes. An item is not itself a button: put the interactive control, a `Button` or a link, in `Item.actions` so the keyboard reaches it, and avoid a click handler on the whole row. Icon media is decorative (the glyphs are `aria-hidden`), so the title and description must carry the meaning, and an image needs its own `alt`.

::Source
