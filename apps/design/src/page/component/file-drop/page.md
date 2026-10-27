# File Drop

A drop zone and file picker with accept patterns and multiple-file mode.

Use a file drop where the user hands the app files: a chat attachment, an import. It is a drop target and a picker in one: dragging files onto the zone and clicking it to browse both end in the same fact. It does not read, upload or validate anything; it reports which files arrived and your Model decides what to do with them. For a plain single-file input without a drop zone, a native file input is enough.

## Examples

The zone lists what it receives. It accepts any file type and several at once; each row can be removed again.

::Demo{name="basic"}

`accept` limits what the picker offers, and the demo keeps only images from a drop, because a drop is not filtered by the browser. It also uses the second OutMessage, `RejectedNonFiles`, to explain a drag of text or a link.

::Demo{name="photos"}

The zone has two state hooks. `data-drag-over` swaps the dashed border for the ring colour and an accent wash while a drag hovers; the first zone below is a static preview with the attribute set by hand. `data-disabled` dims the zone and turns off both the drop and the picker; the second zone is live.

::Demo{name="states"}

Put together, a chat composer takes photos and videos, lists them as removable rows and sends them in one batch. Non-media files are dropped from the list.

::Demo{name="chat"}

## Usage

Keep the FileDrop Model next to the files it has received, fold its Messages with `Update.foldChild`, and handle both OutMessages in `foldOutMessage`. Embed it with `h.submodel`.

```ts
import { Array, Option } from 'effect'
import { Update } from 'foldkit'
import { FileDrop } from '@whatsabi/ui'

// the parent fold
const foldAttachmentsDropOutMessage = FileDrop.OutMessage.match<
  Update.Step<Model, Message>
>({
  ReceivedFiles:
    ({ files }) =>
    model => ({
      model: modifyFields(model, { attachments: Array.appendAll(files) }),
    }),
  RejectedNonFiles: () => model => ({ model }),
})

const foldAttachmentsDrop = Update.foldChild({
  update: FileDrop.update,
  read: (model: Model) => Option.some(model.attachmentsDrop),
  write: (model, nextAttachmentsDrop) =>
    modifyFields(model, { attachmentsDrop: () => nextAttachmentsDrop }),
  toParentMessage: message => Message.GotAttachmentsDropMessage({ message }),
  foldOutMessage: foldAttachmentsDropOutMessage,
})

// in the parent update
GotAttachmentsDropMessage: (({ message }) =>
  foldAttachmentsDrop(model, message),
  // in a Foldkit view
  h.submodel({
    slotId: model.attachmentsDrop.id,
    model: model.attachmentsDrop,
    view: FileDrop.view,
    viewInputs: {
      title: 'Drop photos and videos',
      hint: 'Or click to browse.',
      accept: ['image/*', 'video/*'],
      multiple: true,
    },
    toParentMessage: message => Message.GotAttachmentsDropMessage({ message }),
  }))
```

Create the Model with `FileDrop.init({ id })`; the id goes on the hidden input. `Message.GotAttachmentsDropMessage` wraps the zone's own Messages, and `ReceivedFiles` arrives with a non-empty list.

## Styling hooks

FileDrop sets two boolean attributes on the root `label`, and the classes read them.

| Hook                 | Set when                            | What it changes                                                                                |
| -------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| `data-drag-over`     | a drag hovers over the zone         | `border-ring` and `bg-accent` replace the dashed `border-border` and `bg-input/20`.            |
| `data-disabled`      | `isDisabled` is true                | `opacity-50` and `cursor-not-allowed`; the drag handlers and the input are removed.            |
| `has-focus-visible:` | the hidden input has keyboard focus | The zone shows `border-ring` and a `ring-2 ring-ring/30`, since the input itself is `sr-only`. |

The rest of the look is fixed: `min-h-32`, `rounded-lg`, `border-dashed`, `p-6`, centred text, an icon tile (`size-8 rounded-md bg-muted`), a title and an optional hint.

## API

### FileDrop.init

| Name | Type     | Default | Description                                                    |
| ---- | -------- | ------- | -------------------------------------------------------------- |
| `id` | `string` | -       | Becomes the `id` of the hidden file input; unique on the page. |

### FileDrop.view

| Name         | Type                    | Default | Description                                                                     |
| ------------ | ----------------------- | ------- | ------------------------------------------------------------------------------- |
| `accept`     | `ReadonlyArray<string>` | -       | MIME types or extensions for the picker, joined with commas. Omit for any file. |
| `multiple`   | `boolean`               | `false` | Lets the picker select several files. A drop always accepts several.            |
| `isDisabled` | `boolean`               | `false` | Removes the handlers, disables the input and sets `data-disabled`.              |
| `title`      | `string`                | -       | The first line.                                                                 |
| `hint`       | `string`                | -       | A second line under the title; omitted when absent.                             |
| `className`  | `string`                | -       | Merged last, so it overrides a default class (`min-h-24`).                      |

`FileDrop.className({ className })` returns the zone classes for a target that is not a label.

### OutMessage

| Name               | Payload                                  | Description                                                                              |
| ------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `ReceivedFiles`    | `{ files: NonEmptyReadonlyArray<File> }` | Files were dropped or picked. The list is never empty.                                   |
| `RejectedNonFiles` | `{}`                                     | A drop or change carried no files, such as dragged text or a link. Ignore it or explain. |

## Accessibility

The zone is a `label` around an `input type="file"` that is visually hidden with `sr-only` but still focusable, so the keyboard reaches it, Space or Enter opens the native picker and the label is the input's accessible name (its title and hint). Dropping files is a pointer-only gesture, so the picker is the way for keyboard and assistive-technology users; never make drop the only way in. Announce the result yourself: the demo puts the file list and a polite live region in the Model, because FileDrop reports facts and says nothing aloud.

::Source
