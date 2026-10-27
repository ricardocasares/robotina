# Card

A surface with a header, content and a footer.

Use a card when one thing deserves its own box on the page: a conversation summary, the agent's status, a form section. It groups related content and its actions, and nothing more. For a stack of similar rows use [Item](/components/item); for tabular data use [Table](/components/table).

## Examples

The simplest card is a header with a title and a description, a content area and a footer with one action.

::Demo{name="basic"}

Card has two sizes. The small one tightens the spacing from 16px to 12px, which suits a card inside a dense layout such as a sidebar.

::Demo{name="sizes"}

A header can hold an action, which moves to the top right and spans the title and description. Put `border-b` on the header and `border-t` on the footer to rule them off; the padding follows.

::Demo{name="action"}

Put together, a card reads like a group chat summary: an unread badge as the action, overlapped avatars, the last message, a mute switch and a footer that counts how often the chat was opened.

::Demo{name="group-chat"}

## Usage

Build the card from its parts and pass the builder `h` to each. The parts are plain functions, so the content can be any `Html`, including other components with their own Messages.

```ts
import { Badge, Button, Card } from '@whatsabi/ui'

// in a Foldkit view
Card.view(
  {
    size: 'default',
    children: [
      Card.header(
        {
          children: [
            Card.title({ children: ['Weekend trip'] }, h),
            Card.description({ children: ['12 people'] }, h),
            Card.action(
              { children: [Badge.view({ children: ['3 unread'] }, h)] },
              h,
            ),
          ],
        },
        h,
      ),
      Card.content({ children: ['Grace: I booked the cabin.'] }, h),
      Card.footer(
        {
          children: [
            Button.view(
              {
                variant: 'outline',
                size: 'sm',
                onClick: Message.ClickedOpenChat(),
                children: ['Open chat'],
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
)
```

`Message.ClickedOpenChat()` is the fact the demo records: the card never owns state, the parent counts the click in its Model.

## Styling hooks

Card is not a Foldkit component, so it sets its own `data-*` hooks. They are how the classes find the parts.

| Hook                                       | Set on          | What it changes                                                                                      |
| ------------------------------------------ | --------------- | ---------------------------------------------------------------------------------------------------- |
| `data-slot="card"`                         | the root        | Marks the surface; `*:[img:first-child]:rounded-t-lg` rounds a leading image.                        |
| `data-size="default"` / `"sm"`             | the root        | Sets `--card-spacing` to 16px or 12px, which drives every gap and padding inside.                    |
| `data-slot="card-header"`                  | the header      | A grid that becomes two columns when it holds a `card-action`, two rows when it holds a description. |
| `data-slot="card-action"`                  | the action      | `col-start-2 row-span-2` puts it top right.                                                          |
| `data-slot="card-description"`             | the description | Makes the header reserve a second row.                                                               |
| `border-b` on header, `border-t` on footer | classes you add | `[.border-b]:pb-(--card-spacing)` and `[.border-t]:pt-(--card-spacing)` pad the line.                |

## API

`Card.view` renders the root; every part below takes `{ children, className }` and the builder.

| Name        | Type                            | Default     | Description                                    |
| ----------- | ------------------------------- | ----------- | ---------------------------------------------- |
| `children`  | `ReadonlyArray<Html \| string>` | -           | The parts of the card.                         |
| `size`      | `'default' \| 'sm'`             | `'default'` | Spacing scale, set on the root as `data-size`. |
| `className` | `string`                        | -           | Merged last, so it overrides a default class.  |

| Part                            | Renders  | Notes                                                      |
| ------------------------------- | -------- | ---------------------------------------------------------- |
| `Card.header`                   | `div`    | The grid that holds title, description and action.         |
| `Card.title`                    | `div`    | `text-sm font-medium`.                                     |
| `Card.description`              | `p`      | `text-xs/relaxed text-muted-foreground`.                   |
| `Card.action`                   | `div`    | Sits top right of the header.                              |
| `Card.content`                  | `div`    | Horizontal padding only; add your own vertical rhythm.     |
| `Card.footer`                   | `div`    | A flex row; add `justify-between` to spread its content.   |
| `Card.className({ className })` | `string` | The root classes, to put the card look on another element. |

## Accessibility

A card has no role and takes no focus, so it is invisible to assistive technology: what you put inside it carries the meaning. The title is a `div` to match Mira; when the card heads a section, put a heading inside it (`h.h3`) so the section is reachable by heading navigation. An action button needs its own accessible name, and a clickable card should be a link or a button inside the card, not a handler on the surface.

::Source
