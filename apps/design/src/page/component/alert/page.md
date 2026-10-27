# Alert

A callout with an optional icon, a title, a description and an action. Reach for it when something on the page needs the reader's attention without taking them elsewhere: a lost connection, a failed scan, a tip. For a short-lived confirmation use a [Toast](/components/toast); for a count or a status word use a [Badge](/components/badge).

## Examples

### Basic

`Alert.view` takes the slots by name: `icon`, `title`, `description` and `action`, and renders the card surface with the right grid around them. Every slot is optional.

::Demo{name="basic"}

### Variants

`default` is the card colour. `destructive` turns the text and icon red and the description a shade softer. Pick it for what has gone wrong, not for emphasis.

::Demo{name="variants"}

### Layouts

The grid adapts to what you give it. With an icon, the text moves into a second column and the icon spans both rows. Without one, the text fills the width. A title alone and a description alone both work. The last alert uses `role: 'status'`, a polite live region that does not interrupt a screen reader the way the default `alert` role does.

::Demo{name="layouts"}

### With an action

The composed example is a connection banner with three states. Offline is destructive and carries a `Retry` action: with an `action`, the root reserves room on the right (`pr-18`) and pins the button in the corner. Pressing it starts a Command that waits two seconds, the alert becomes a status with a spinning icon, and a Message brings it online.

::Demo{name="connection"}

## Usage

Build the alert from the Model state it describes. Create the action button with the same `h` and the Message it should send.

```ts
import { Alert, Button, Icon } from '@robotina/ui'

Alert.view(
  {
    variant: 'destructive',
    icon: Icon.triangleAlert(''),
    title: ['You are offline'],
    description: ['Messages will send when you reconnect.'],
    action: Button.view(
      {
        onClick: Message.ClickedRetryConnection(),
        size: 'xs',
        variant: 'outline',
        children: ['Retry'],
      },
      h,
    ),
  },
  h,
)
```

## Styling hooks

Alert is presentational, so Foldkit sets no state attributes on it. The classes react to which slots are present.

| Hook                                 | What it does                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| `data-slot="alert"`                  | The root grid. `data-variant` holds the variant name.                          |
| `has-[>svg]:grid-cols-[auto_1fr]`    | Makes a second column for the text when the icon is a direct child.            |
| `*:[svg]:row-span-2`                 | Lets the icon span the title and the description.                              |
| `group-has-[>svg]/alert:col-start-2` | Moves the title into the second column when there is an icon.                  |
| `has-data-[slot=alert-action]`       | Adds `pr-18` so the text clears the action.                                    |
| `data-slot="alert-title"`            | The `font-medium` title. Links inside it are underlined.                       |
| `data-slot="alert-description"`      | The muted description. In the destructive variant it is `text-destructive/90`. |
| `data-slot="alert-action"`           | Pins the action to the top right with `absolute top-1.5 right-2`.              |

## API

`Alert.view(config, h)` takes these fields. `Alert.className({ variant, className })` returns the class string for the root on another element.

| Name          | Type                            | Default     | Description                                                                     |
| ------------- | ------------------------------- | ----------- | ------------------------------------------------------------------------------- |
| `icon`        | `Html`                          | —           | An `Icon` helper called with `''`. It must be an `svg`, so the grid can see it. |
| `title`       | `ReadonlyArray<Html \| string>` | —           | The heading line.                                                               |
| `description` | `ReadonlyArray<Html \| string>` | —           | The supporting text.                                                            |
| `action`      | `Html`                          | —           | A control pinned to the top right, usually an extra-small `Button`.             |
| `variant`     | `'default' \| 'destructive'`    | `'default'` | Picks the colours.                                                              |
| `role`        | `'alert' \| 'status'`           | `'alert'`   | The live-region role.                                                           |
| `className`   | `string`                        | —           | Merged last, so it wins over a default.                                         |

## Accessibility

The root has `role="alert"`, an assertive live region: a screen reader announces the alert as soon as it appears in the DOM, even from another part of the page. Use that for something the reader must act on, and switch to `role: 'status'` for information that can wait. Text alone carries the meaning, so the title should say what happened without the icon, which is hidden from assistive technology. Render the alert when the state changes, rather than showing it at page load, and keep the action reachable by keyboard: it is an ordinary button in the tab order.

::Source
