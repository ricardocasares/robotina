# Empty

What a list, a screen or a search shows when there is nothing to show yet. Reach for it to say why it is empty and what to do next, instead of leaving a blank panel. Use an [Alert](/components/alert) for a problem the reader must notice, and a [Skeleton](/components/skeleton) while the content is still on its way.

## Examples

### Basic

`Empty.view` is a centred column. It is composed from parts: `Empty.header` holds the text and `Empty.title` and `Empty.description` fill it. The root draws no border, so the demo adds `border` to get the dashed outline Mira sets up.

::Demo{name="basic"}

### With media

`Empty.media` sits above the title. The default variant is transparent, so you size and colour the icon yourself, as the first card does. The `icon` variant draws a 32px muted square and sizes the icon for you.

::Demo{name="media"}

### An empty inbox

The composed example is the inbox before and after the first chat. The Model holds the conversations. While there are none, the empty state offers one action, `Start a chat`; once there are some, a list replaces it, and `Archive all` brings the empty state back. Both buttons dispatch a Message and the view decides what to show with `Array.match`.

::Demo{name="inbox"}

## Usage

Branch on the Model to choose between the empty state and the content. Put the one action that gets the reader out of the empty state in `Empty.content`.

```ts
import { Button, Empty, Icon } from '@whatsabi/ui'

Empty.view(
  {
    className: 'max-w-sm border',
    children: [
      Empty.header(
        {
          children: [
            Empty.media({ variant: 'icon', children: [Icon.search('')] }, h),
            Empty.title({ children: ['No conversations yet'] }, h),
            Empty.description(
              { children: ['Start a chat and it will show up here.'] },
              h,
            ),
          ],
        },
        h,
      ),
      Empty.content(
        {
          children: [
            Button.view(
              {
                onClick: Message.ClickedStartChat(),
                children: ['Start a chat'],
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

## Styling hooks

Empty is presentational, so Foldkit sets no state attributes on it. Each part carries a `data-slot`, and the media a `data-variant`.

| Hook                            | What it does                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `data-slot="empty"`             | The root: a centred flex column with `p-6`, `gap-4` and `text-balance`.                                  |
| `data-slot="empty-header"`      | Stacks the media, title and description, at most `max-w-sm` wide.                                        |
| `data-slot="empty-icon"`        | The media. `data-variant` is `default` (transparent) or `icon` (a `size-8` muted square).                |
| `data-slot="empty-title"`       | The `text-sm font-medium` title.                                                                         |
| `data-slot="empty-description"` | Muted `text-xs/relaxed` text. Direct child links are underlined and turn to the primary colour on hover. |
| `data-slot="empty-content"`     | The actions, centred in a column at most `max-w-sm` wide.                                                |

## API

Every part takes `children` and `className`. `Empty.className({ className })` returns the class string for the root on another element.

| Part                | Name        | Type                            | Default     | Description                                            |
| ------------------- | ----------- | ------------------------------- | ----------- | ------------------------------------------------------ |
| `Empty.view`        | `children`  | `ReadonlyArray<Html \| string>` | —           | The header and the content.                            |
| `Empty.view`        | `className` | `string`                        | —           | Merged last. Add `border` here for the dashed outline. |
| `Empty.header`      | `children`  | `ReadonlyArray<Html \| string>` | —           | The media, title and description.                      |
| `Empty.media`       | `variant`   | `'default' \| 'icon'`           | `'default'` | `icon` draws the muted rounded square.                 |
| `Empty.title`       | `children`  | `ReadonlyArray<Html \| string>` | —           | A short statement of what is missing.                  |
| `Empty.description` | `children`  | `ReadonlyArray<Html \| string>` | —           | One sentence on why, or what to do.                    |
| `Empty.content`     | `children`  | `ReadonlyArray<Html \| string>` | —           | The actions, usually one `Button`.                     |

## Accessibility

Empty adds no role: it is plain text and buttons in reading order, so the title reads first and the action last. Write the title so it makes sense alone ("No conversations yet" says more than "Nothing here"). The icon is decorative and hidden from assistive technology. If the empty state replaces content after a user action, such as a search, announce it with a live region on the container so a screen reader hears the change.

::Source
