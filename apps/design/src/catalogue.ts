/**
 * The catalogue: every component, showcase card and block the design app
 * knows about. The sidebar, the index pages and the scaffold generator read
 * it, so adding an entry here is the first step of adding a page.
 *
 * A component's `kind` says where its behaviour comes from: `Foldkit` wraps a
 * `@foldkit/ui` component (its `foldkitDocs` path points at foldkit.dev);
 * `Robotina` is built in `@robotina/ui` because Foldkit UI has no counterpart.
 */

export type Kind = 'Foldkit' | 'Robotina'

export type Group =
  | 'Forms'
  | 'Feedback'
  | 'Overlays'
  | 'Selection'
  | 'Navigation'
  | 'Data'
  | 'Motion'

export type ComponentEntry = Readonly<{
  slug: string
  name: string
  kind: Kind
  group: Group
  summary: string
  foldkitDocs?: string
}>

export const GROUPS: ReadonlyArray<Group> = [
  'Forms',
  'Feedback',
  'Overlays',
  'Selection',
  'Navigation',
  'Data',
  'Motion',
]

export const COMPONENTS: ReadonlyArray<ComponentEntry> = [
  // Forms
  {
    slug: 'button',
    name: 'Button',
    kind: 'Foldkit',
    group: 'Forms',
    summary: 'A button in six variants and eight sizes, including icon-only.',
    foldkitDocs: 'ui/button',
  },
  {
    slug: 'input',
    name: 'Input',
    kind: 'Foldkit',
    group: 'Forms',
    summary:
      'A single-line text field with a label, a description and an invalid state.',
    foldkitDocs: 'ui/input',
  },
  {
    slug: 'textarea',
    name: 'Textarea',
    kind: 'Foldkit',
    group: 'Forms',
    summary: 'A multi-line text field that grows with its content.',
    foldkitDocs: 'ui/textarea',
  },
  {
    slug: 'select',
    name: 'Select',
    kind: 'Foldkit',
    group: 'Forms',
    summary: 'The native select, styled, with a chevron and an invalid state.',
    foldkitDocs: 'ui/select',
  },
  {
    slug: 'fieldset',
    name: 'Fieldset',
    kind: 'Foldkit',
    group: 'Forms',
    summary:
      'Groups related controls under a legend; disabling it disables them all.',
    foldkitDocs: 'ui/fieldset',
  },
  {
    slug: 'label',
    name: 'Label',
    kind: 'Robotina',
    group: 'Forms',
    summary: 'A caption for a control, dimmed when the control is disabled.',
  },
  {
    slug: 'input-group',
    name: 'Input Group',
    kind: 'Robotina',
    group: 'Forms',
    summary:
      'An input with addons: a leading icon, a trailing button, a unit or a keyboard hint.',
  },
  {
    slug: 'checkbox',
    name: 'Checkbox',
    kind: 'Foldkit',
    group: 'Forms',
    summary:
      'A checkbox with checked, indeterminate, disabled and read-only states.',
    foldkitDocs: 'ui/checkbox',
  },
  {
    slug: 'switch',
    name: 'Switch',
    kind: 'Foldkit',
    group: 'Forms',
    summary: 'An on/off toggle with a label and an optional description.',
    foldkitDocs: 'ui/switch',
  },
  {
    slug: 'radio-group',
    name: 'Radio Group',
    kind: 'Foldkit',
    group: 'Forms',
    summary:
      'A set of mutually exclusive options with roving focus and per-option descriptions.',
    foldkitDocs: 'ui/radio-group',
  },
  {
    slug: 'slider',
    name: 'Slider',
    kind: 'Foldkit',
    group: 'Forms',
    summary: 'A numeric range input driven by pointer or keyboard.',
    foldkitDocs: 'ui/slider',
  },
  {
    slug: 'toggle',
    name: 'Toggle',
    kind: 'Robotina',
    group: 'Forms',
    summary: 'A two-state button that stays pressed, alone or in a group.',
  },
  {
    slug: 'file-drop',
    name: 'File Drop',
    kind: 'Foldkit',
    group: 'Forms',
    summary:
      'A drop zone and file picker with accept patterns and multiple-file mode.',
    foldkitDocs: 'ui/file-drop',
  },
  // Feedback
  {
    slug: 'meter',
    name: 'Meter',
    kind: 'Foldkit',
    group: 'Feedback',
    summary:
      'A measurement within a known range, with low, high and optimum marks.',
    foldkitDocs: 'ui/meter',
  },
  {
    slug: 'progress',
    name: 'Progress',
    kind: 'Foldkit',
    group: 'Feedback',
    summary: 'Task progress, determinate or indeterminate.',
    foldkitDocs: 'ui/progress',
  },
  {
    slug: 'toast',
    name: 'Toast',
    kind: 'Foldkit',
    group: 'Feedback',
    summary:
      'Transient notifications stacked in a corner, each with its own timer and animation.',
    foldkitDocs: 'ui/toast',
  },
  {
    slug: 'alert',
    name: 'Alert',
    kind: 'Robotina',
    group: 'Feedback',
    summary: 'A callout with an icon, a title and a description.',
  },
  {
    slug: 'badge',
    name: 'Badge',
    kind: 'Robotina',
    group: 'Feedback',
    summary: 'A small pill for a status or a count.',
  },
  {
    slug: 'spinner',
    name: 'Spinner',
    kind: 'Robotina',
    group: 'Feedback',
    summary: 'An indeterminate activity indicator.',
  },
  {
    slug: 'skeleton',
    name: 'Skeleton',
    kind: 'Robotina',
    group: 'Feedback',
    summary: 'A pulsing placeholder for content that is still loading.',
  },
  {
    slug: 'empty',
    name: 'Empty',
    kind: 'Robotina',
    group: 'Feedback',
    summary: 'An empty state with an icon, a message and a call to action.',
  },
  // Overlays
  {
    slug: 'popover',
    name: 'Popover',
    kind: 'Foldkit',
    group: 'Overlays',
    summary: 'A floating panel of arbitrary content anchored to a trigger.',
    foldkitDocs: 'ui/popover',
  },
  {
    slug: 'tooltip',
    name: 'Tooltip',
    kind: 'Foldkit',
    group: 'Overlays',
    summary:
      'A short label that appears on hover after a delay, or at once on focus.',
    foldkitDocs: 'ui/tooltip',
  },
  {
    slug: 'menu',
    name: 'Menu',
    kind: 'Foldkit',
    group: 'Overlays',
    summary:
      'A dropdown of actions with groups, headings, separators and typeahead.',
    foldkitDocs: 'ui/menu',
  },
  {
    slug: 'hover-intent',
    name: 'Hover Card',
    kind: 'Foldkit',
    group: 'Overlays',
    summary:
      'A preview card that opens on deliberate hover or focus, built on Hover Intent.',
    foldkitDocs: 'ui/hover-intent',
  },
  {
    slug: 'dialog',
    name: 'Dialog',
    kind: 'Foldkit',
    group: 'Overlays',
    summary:
      'A modal over a backdrop with focus trapping and scroll locking; also as a side sheet.',
    foldkitDocs: 'ui/dialog',
  },
  // Selection
  {
    slug: 'listbox',
    name: 'Listbox',
    kind: 'Foldkit',
    group: 'Selection',
    summary:
      'A custom select with a persistent selection, keyboard navigation and typeahead.',
    foldkitDocs: 'ui/listbox',
  },
  {
    slug: 'combobox',
    name: 'Combobox',
    kind: 'Foldkit',
    group: 'Selection',
    summary: 'An autocomplete input that filters a list as the user types.',
    foldkitDocs: 'ui/combobox',
  },
  {
    slug: 'calendar',
    name: 'Calendar',
    kind: 'Foldkit',
    group: 'Selection',
    summary:
      'An inline month grid with keyboard navigation and min, max and disabled dates.',
    foldkitDocs: 'ui/calendar',
  },
  {
    slug: 'date-picker',
    name: 'Date Picker',
    kind: 'Foldkit',
    group: 'Selection',
    summary: 'An input paired with a popover calendar.',
    foldkitDocs: 'ui/date-picker',
  },
  // Navigation
  {
    slug: 'tabs',
    name: 'Tabs',
    kind: 'Foldkit',
    group: 'Navigation',
    summary:
      'Tabbed panels with arrow-key navigation, in a filled or a line style.',
    foldkitDocs: 'ui/tabs',
  },
  {
    slug: 'nav',
    name: 'Nav',
    kind: 'Foldkit',
    group: 'Navigation',
    summary:
      'A navigation landmark of links that marks the current destination.',
    foldkitDocs: 'ui/nav',
  },
  {
    slug: 'breadcrumb',
    name: 'Breadcrumb',
    kind: 'Robotina',
    group: 'Navigation',
    summary: 'The path to the current page, with separators and an ellipsis.',
  },
  {
    slug: 'disclosure',
    name: 'Disclosure',
    kind: 'Foldkit',
    group: 'Navigation',
    summary:
      'A show/hide toggle for collapsible sections, accordions and FAQs.',
    foldkitDocs: 'ui/disclosure',
  },
  // Data
  {
    slug: 'card',
    name: 'Card',
    kind: 'Robotina',
    group: 'Data',
    summary: 'A surface with a header, content and a footer.',
  },
  {
    slug: 'table',
    name: 'Table',
    kind: 'Robotina',
    group: 'Data',
    summary: 'A data table with a caption, a header, rows and a footer.',
  },
  {
    slug: 'item',
    name: 'Item',
    kind: 'Robotina',
    group: 'Data',
    summary:
      'A list row with media, a title, a description and trailing actions.',
  },
  {
    slug: 'avatar',
    name: 'Avatar',
    kind: 'Robotina',
    group: 'Data',
    summary:
      'A round picture with a text fallback, alone or overlapped in a group.',
  },
  {
    slug: 'separator',
    name: 'Separator',
    kind: 'Robotina',
    group: 'Data',
    summary: 'A hairline between sections, horizontal or vertical.',
  },
  {
    slug: 'kbd',
    name: 'Kbd',
    kind: 'Robotina',
    group: 'Data',
    summary: 'A keyboard key or shortcut.',
  },
  {
    slug: 'typography',
    name: 'Typography',
    kind: 'Robotina',
    group: 'Data',
    summary:
      'Headings, paragraphs, lists, quotes and inline code for page copy.',
  },
  {
    slug: 'virtual-list',
    name: 'Virtual List',
    kind: 'Foldkit',
    group: 'Data',
    summary:
      'A long list that mounts only the rows in view plus an overscan buffer.',
    foldkitDocs: 'ui/virtual-list',
  },
  {
    slug: 'drag-and-drop',
    name: 'Drag and Drop',
    kind: 'Foldkit',
    group: 'Data',
    summary: 'Sortable lists and cross-container moves by pointer or keyboard.',
    foldkitDocs: 'ui/drag-and-drop',
  },
  // Motion
  {
    slug: 'animation',
    name: 'Animation',
    kind: 'Foldkit',
    group: 'Motion',
    summary: 'Enter and leave transitions coordinated through data attributes.',
    foldkitDocs: 'ui/animation',
  },
]

export type CardEntry = Readonly<{
  slug: string
  title: string
  description: string
}>

/** The showcase: one card per everyday Robotina task, each composing several components. */
export const CARDS: ReadonlyArray<CardEntry> = [
  {
    slug: 'recent-conversations',
    title: 'Recent conversations',
    description: 'A table of chats with unread counts and row actions.',
  },
  {
    slug: 'message-composer',
    title: 'Message composer',
    description:
      'A textarea with attachments, a send button and a character count.',
  },
  {
    slug: 'agent-status',
    title: 'Agent status',
    description:
      'The in-browser model loading, with progress and a cancel action.',
  },
  {
    slug: 'notification-preferences',
    title: 'Notification preferences',
    description:
      'Checkboxes and switches for what the agent may interrupt you with.',
  },
  {
    slug: 'link-device',
    title: 'Link a device',
    description: 'The QR code to scan from WhatsApp, with a refresh countdown.',
  },
  {
    slug: 'schedule-message',
    title: 'Schedule a message',
    description: 'A date picker and a time select for a message to send later.',
  },
  {
    slug: 'pick-model',
    title: 'Pick a model',
    description: 'A combobox over the models the browser can run, with sizes.',
  },
  {
    slug: 'contact-hover-card',
    title: 'Contact hover card',
    description: 'A preview of a contact on hover, with their last message.',
  },
  {
    slug: 'agent-tools',
    title: 'Agent tools',
    description:
      'Toggles for the tools the agent may call, with a slider for autonomy.',
  },
  {
    slug: 'account-access',
    title: 'Account access',
    description: 'A passphrase form with validation and a reveal button.',
  },
  {
    slug: 'upload-media',
    title: 'Upload media',
    description: 'A drop zone for images and documents, with the queued files.',
  },
  {
    slug: 'empty-inbox',
    title: 'Empty inbox',
    description: 'The empty state before the first conversation arrives.',
  },
  {
    slug: 'usage-meter',
    title: 'Usage',
    description: 'Meters for storage, messages today and the model cache.',
  },
  {
    slug: 'conversation-actions',
    title: 'Conversation actions',
    description:
      'A menu of actions and the confirmation dialog for the destructive one.',
  },
]

export type BlockEntry = Readonly<{
  slug: string
  title: string
  description: string
}>

/** The blocks: whole screens assembled from the components. */
export const BLOCKS: ReadonlyArray<BlockEntry> = [
  {
    slug: 'sidebar-shell',
    title: 'Sidebar shell',
    description:
      'The app frame: a collapsible sidebar, a header with breadcrumbs and the content area.',
  },
  {
    slug: 'login',
    title: 'Link device',
    description:
      'The sign-in screen: scan a QR code from WhatsApp, or enter a pairing code.',
  },
  {
    slug: 'dashboard',
    title: 'Dashboard',
    description: 'Stat cards, a conversations table and the agent status.',
  },
  {
    slug: 'settings',
    title: 'Settings',
    description:
      'Fieldsets of switches, selects and inputs with a sticky save bar.',
  },
  {
    slug: 'chat',
    title: 'Chat',
    description: 'The conversation list, the message thread and the composer.',
  },
]
