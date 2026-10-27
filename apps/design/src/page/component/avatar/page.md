# Avatar

A round picture with a text fallback, alone or overlapped in a group.

An avatar stands for a person or a chat: their photo when you have one, their initials or an icon when you do not. Use it in lists, headers and message bubbles. When the photo is the only thing on the line, pair it with a name; an avatar alone is a picture, not a label.

## Examples

An avatar shows its image when you give it a source, and its fallback when you do not. The fallback is any content: initials, or an icon for a contact you have not named.

::Demo{name="basic"}

There are three sizes, `sm`, `default` and `lg`, for a picture and for a fallback. The fallback text scales with the avatar.

::Demo{name="sizes"}

A group overlaps its avatars with a ring in the page background between them, so each edge stays readable. Pass an overflow count to show how many more there are.

::Demo{name="group"}

In a group chat header the group takes the first four members and counts the rest. The buttons change the member count, so the overflow circle appears and disappears.

::Demo{name="group-chat"}

## Usage

`maybeSrc` is an `Option`: `Option.some(url)` shows the image, `Option.none()` shows the fallback. `alt` names the avatar either way: it is the image's `alt` and the fallback's accessible name.

```ts
import { Option } from 'effect'
import { Avatar } from '@whatsabi/ui'

// in a Foldkit view
Avatar.group(
  {
    maybeOverflowCount: Option.some(9),
    children: members.map(member =>
      Avatar.view(
        {
          alt: member.name,
          size: 'sm',
          maybeSrc: member.maybePictureUrl,
          fallback: [initialsOf(member.name)],
        },
        h,
      ),
    ),
  },
  h,
)
```

The overflow circle is counted from your data (`members.length - visible`); the group does not slice its children for you.

## Styling hooks

Avatar is not a Foldkit component, so it sets its own hooks. The root carries `data-slot` and `data-size`; the rest of the classes read them.

| Hook                             | Set on       | What it changes                                                                                |
| -------------------------------- | ------------ | ---------------------------------------------------------------------------------------------- |
| `data-slot="avatar"`             | the root     | A group ringed with `*:data-[slot=avatar]:ring-2` finds its avatars by it.                     |
| `data-size="sm"` / `"lg"`        | the root     | `data-[size=sm]:size-6` and `data-[size=lg]:size-10`; the default is `size-8`.                 |
| `data-slot="avatar-image"`       | the image    | `aspect-square size-full rounded-full object-cover`.                                           |
| `data-slot="avatar-fallback"`    | the fallback | `bg-muted text-muted-foreground`; the text shrinks to `text-xs` in a small avatar.             |
| `data-slot="avatar-group"`       | the group    | `-space-x-2` overlaps the avatars.                                                             |
| `data-slot="avatar-group-count"` | the count    | A muted circle sized to the largest avatar in the group, found with `group-has-data-[size=…]`. |

## API

### Avatar.view

| Name        | Type                            | Default     | Description                                                      |
| ----------- | ------------------------------- | ----------- | ---------------------------------------------------------------- |
| `alt`       | `string`                        | -           | The image's alternative text and the fallback's accessible name. |
| `maybeSrc`  | `Option<string>`                | -           | Shows the image when some, the fallback when none.               |
| `fallback`  | `ReadonlyArray<Html \| string>` | -           | Initials or an icon, shown when there is no image.               |
| `size`      | `'default' \| 'sm' \| 'lg'`     | `'default'` | 32px, 24px or 40px.                                              |
| `className` | `string`                        | -           | Merged last, so it overrides a default class.                    |

### Avatar.group

| Name                 | Type                  | Default | Description                                |
| -------------------- | --------------------- | ------- | ------------------------------------------ |
| `children`           | `ReadonlyArray<Html>` | -       | The avatars to overlap.                    |
| `maybeOverflowCount` | `Option<number>`      | -       | Shown as a trailing "+N" circle when some. |
| `className`          | `string`              | -       | Merged last.                               |

## Accessibility

The image carries `alt`, and the fallback is a `role="img"` span with `aria-label`, so both announce the same name. Leave `alt` meaningful for a person ("Ada Lovelace"), not "avatar". If the name already appears as text next to the avatar, hide the avatar from assistive technology by wrapping it in an element with `aria-hidden`. The overflow count is plain text ("+5"); give the group an accessible name ("12 members") when the count matters.

::Source
