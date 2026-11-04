# Message classification: the MVP

Draft, not yet part of `DESIGN.md`. Once agreed, the contracts below move
into `DESIGN.md` and this file goes away.

Robotina classifies the WhatsApp messages the account receives with a
decision model running in the browser, against questions the person writes
themselves: which part of the business a message is for, how urgent it is,
whether a human has to step in. The verdicts make the chats navigable
("accounting, over 60%") today and drive automations later.

## The decisions this plan makes

1. **The unit is one incoming message, read with its recent context.** Each
   message a contact sends is classified on its own, but the model sees the
   last few messages of the chat before it (both sides) so "ok, send it" is
   not scored in a vacuum. The verdict is filed on that one message.
   Messages the person sends are context only, never classified.
2. **A chat's classification is derived, not computed.** The chat list reads
   the verdict of a chat's latest classified message. No second pass, no
   chat-level model call, nothing to keep in sync.
3. **A classifier is a `Decision` with a name and a version.** The three
   kinds map one to one onto `effect/ai`: Choice → `Decision.classify`,
   Score → `Decision.rate`, Yes/no → `Decision.probability`. Every enabled
   classifier is scored in one forward pass per message. Editing a
   classifier bumps its version; verdicts remember the version they came
   from, so stale ones are visible and re-runnable.
4. **Durability comes from the data, not from a journal.** The work queue is
   a table in the same PGlite database as the messages; a job is idempotent
   (the same message and classifier set always yield the same verdict), so a
   tab that closes mid-run loses nothing: the next boot drains what is left.
   Effect's `workflow` module waits for the automations, where a run has
   several steps and waits on people.
5. **Testing is the product, not a tool beside it.** The builder has a
   live "try it" panel, a table of examples with expected answers that can
   come from the person, from real chat history or from a language model,
   and a "run over history" that doubles as the backfill. The test table is
   how the person finds out whether their questions work on their messages
   before they rely on them.
6. **kev is the model family, and the state is JSON.** kev serves the
   TypeSafe request shape: a JSON state, up to 8,192 state tokens, every
   question scored in one pass, and a Qwen3 base that has seen Spanish.
   open-jev (plain-text states, 256 state tokens, English) is not a
   target; it stays in the catalogue for the Models page but the
   classification pipeline does not bend to fit it.

## What the spike found

Milestone 0 ran on 2026-11-03: twenty Spanish WhatsApp messages of a small
business (synthetic, labelled by hand: area, urgency, needs a human), kev
0.6B, 15 state and option variants, through the provider's browser tests.
Each number is out of 20 messages unless noted. The spike file is kept
outside the repository; the real-message run is still owed.

- **A catch-all option swallows kev.** With `otro` in the list, however it
  is described (`Nada de lo anterior`, no description, or a positive one
  such as `Saludos, charla personal, noticias`), kev picked it 15 to 17
  times out of 20, at 60 to 99%. Without it, area was right 13 to 14 of the
  17 business messages, and the three off-topic messages landed with a low
  top probability (34 to 62%) where business ones sat at 85 to 100%. A
  separate yes/no gate ("is this about the business?") did not help
  (14/20). So the threshold is the catch-all: no `other` option, and the
  filter's minimum probability leaves the off-topic messages out.
- **Yes/no with both sides described is kev's strongest kind.** "Needs a
  human" was right 19 of 20 in Spanish, 14 of 20 in English with the same
  criteria translated. Ask in the language of the messages.
- **A scale is the weak kind.** Four urgency levels were exact 5 of 20
  and within one level 14 of 20, with kev leaning to `alta`; three levels
  were exact 8 of 20 and within one level 18 of 20; describing the levels
  as response times did worse. Fewer levels, filters on "this level or
  above", and the `rating` (the expected level) shown next to the label.
  Where a yes/no says the same thing ("does this need an answer today?"),
  prefer it.
- **The JSON state works, and context helps.** The full state (`chat`,
  `earlier`, `message`) with questions that name `message` scored as well
  as or better than plain text on every question, and it was the only
  shape that got "si, ese" right, from the earlier messages. Questions
  may name the key (`message`) or say "el último mensaje"; both work.
- **Cost.** 120 to 180 ms per pass for six questions on this Mac's GPU,
  model resident; kev 0.6B loads in a few seconds from the cache.
- **kev 4B, same messages and variants.** Area without a catch-all 16 of
  17 (0.6B: 14); with a catch-all it still over-picks it, 8 of 20 against
  0.6B's 15, so the no-catch-all rule holds for both. Scales within one
  level 17 and 20 of 20 for four and three levels (0.6B: 14 and 18),
  exact no better, leaning to the middle where 0.6B leans high. "Needs a
  human" 18 of 20, the same. About 1,040 ms per pass, seven times 0.6B,
  with a 4 s first pass. Off-topic messages without a catch-all top out
  at 50 to 57%, but so do the short context-dependent business ones ("ok
  dale, gracias" 56%, "si, ese" 58%), so a 60% threshold drops both: the
  threshold separates confident from unsure, not business from personal.
  Verdict: 0.6B is the default, 4B the accuracy option for a GPU that
  can afford a second per message.
- **Julia 1 and GLiNER2.5-Decide, same messages, through the open-jev
  library** (the two non-kev models of the typed-decisions benchmark worth
  a look: Julia for its multilingual base and speed, GLiNER for beating
  kev 0.6B on that benchmark). Neither earns a new engine family now.
  Julia: area 10 to 11 of 17 (kev 14), scales always `alta`, yes/no 17 of
  20 as a question and 13 as a statement, 31 to 51 ms per state, three to
  four times faster than kev; its catch-all is not an attractor (picked 1
  to 2 times). GLiNER: area 11 to 13 of 17, but its probabilities are
  flat for Spanish: every yes/no answer sits between 25 and 50%, the
  three-level scale answers `media` twenty times out of twenty, and the
  area winner is often under 50%, so a threshold filter would have
  nothing to work with. Also learnt from the control run: through
  open-jev, which drops yes/no descriptions for kev, kev 0.6B's "needs a
  human" fell from 19 to 13 of 20, so the described outcomes are worth
  six answers and the builder should ask for them.
- **The misses are reasonable.** "Se cayó todo… estamos perdiendo
  ventas" went to sales, "¿hacen integraciones con Mercado Pago?" to
  accounting. Descriptions that name such cases ("una tienda caída es
  soporte, aunque hable de ventas") are the tool the Tests tab exists for.

## What gets classified

- **Eligible messages**: incoming (`isFromMe` false), in a `Person` or
  `Group` chat (not broadcasts, newsletters, bots, the status chat), with
  text the model can read: `Text`, the caption of an `Image` or `Video`,
  the file name of a `Document`. Stickers, reactions, audio, system rows
  and deleted messages are skipped. Voice notes join once a transcribing
  model is wired in; nothing here closes that door.
- **The state the model reads** (`ClassificationInput`): a JSON value,
  the `input` of the `Decision` definition, rendered by the provider's
  default `DecisionQuestions.render` into the `key: value` and `- item`
  lines kev was trained on. Nothing is formatted by hand.

  ```ts
  export const Input = Schema.Struct({
    chat: Schema.Struct({ name: Schema.String, kind: ChatKind }),
    earlier: Schema.Array(
      Schema.Struct({ from: Schema.String, text: Schema.String }),
    ), // oldest first
    message: Schema.Struct({
      from: Schema.String,
      text: Schema.String,
      sentAt: Schema.String,
    }), // the one to judge
  })
  ```

  which kev reads as

  ```
  chat:
    name: Lucía Pérez
    kind: Person
  earlier:
    - from: You
      text: Sent the invoice for October yesterday.
    - from: Lucía
      text: Got it, thanks
  message:
    from: Lucía
    text: The total is wrong, we agreed on 12k not 15k. Need this fixed today
    sentAt: 2026-11-03 09:14
  ```

  `earlier` holds the previous bubbles of the chat up to a budget of about
  2,000 tokens (measured with the engine's tokenizer, kev's own, so the
  cut is exact), oldest dropped first; the message to classify is never
  cut. kev allows 8,192 state tokens, so the budget is a cost choice (a
  forward pass grows with the sequence), not a limit, and it is one
  constant to raise. Sender names come from `Directory.senderName`; the
  person's own side is `You`. Questions refer to `message`, so a question
  reads "Which part of the business is `message` for?" and the context
  cannot be mistaken for the thing being judged.

- **Which messages, in time**: live messages from the moment the first
  classifier is enabled. History is classified only when the person asks
  ("run over history"), because a full backfill is minutes of GPU time on a
  laptop and hours on WASM.

Why not groups of messages: people send bursts ("hi", "quick question",
"is the invoice ready?"), and a burst is the natural unit. But a burst has
no stable identity until it ends, which makes filing, retrying and
navigating awkward. Per-message with context gets most of the benefit; a
later step can debounce a burst into one pass that files the same verdict
on each message of the burst.

## The domain

```ts
// src/domain/classifier.ts
export const ClassifierId // a branded string (nanoid-style, generated once)
export const Option = Schema.Struct({
  label: Schema.String, // short, shown in chips and filters: 'accounting'
  maybeDescription: Schema.Option(Schema.String), // what belongs here, for the model
})
export const Kind = defineTaggedUnion({
  Choice: { options: Schema.Array(Option) }, // at least 2 options; no catch-all (the spike: kev picks it), the filter's threshold is the catch-all
  Score: { levels: Schema.Array(Option) }, // 2 to 5, lowest first; the description is what that level looks like
  YesNo: {
    maybeYes: Schema.Option(Schema.String),
    maybeNo: Schema.Option(Schema.String),
  }, // what a yes and a no look like, optional
})
export const Classifier = Schema.Struct({
  id: ClassifierId,
  name: Schema.String, // 'Area', 'Priority', 'Needs a human'
  question: Schema.String, // the instructions, phrased as a question about "this message"
  kind: Kind,
  isEnabled: Schema.Boolean,
  showsInChat: Schema.Boolean, // chips under the message and on the chat row
  version: Schema.Int, // bumped by every change to question or kind
  updatedAt: Schema.Int,
})
export const fresh: (id, name) => Classifier // Choice with two empty options, disabled
export const edit: (classifier, change) => Classifier // bumps version when the question or the kind changed
export const validate: (
  classifier,
) => Result<Classifier, ReadonlyArray<ValidationIssue>> // non-empty question, 2+ options, unique labels, a warning (not an error) for a catch-all label such as 'otro' / 'other'
export const toDecision: (classifier) => Decision.Any // Choice → classify (criteria label → description | null); Score → rate; YesNo → probability (criteria when either side is described)
export const toDecisions: (classifiers) => Record<ClassifierId, Decision.Any> // the enabled ones, for one DecisionModel.decideSettled
```

```ts
// src/domain/verdict.ts
export const Answer = defineTaggedUnion({
  Choice: { label, probabilities: Schema.Record(Schema.String, Schema.Number), confidence },
  Score: { rating: Schema.Number, label, probabilities, confidence }, // rating is the expected level, label the most likely one
  YesNo: { probability: Schema.Number }, // p(yes)
})
export const Verdict = Schema.Struct({
  chatJid: ChatJid,
  messageId: Schema.String, // ChatMessage.idOf
  timestamp: Schema.Int, // the message's
  classifierId: ClassifierId,
  version: Schema.Int,
  modelId: Schema.String,
  answer: Answer,
  decidedAt: Schema.Int,
})
export const fromAnswer: (decision: DecisionModel answer, …) => Answer
export const isStale: (verdict, classifier) => boolean // version behind
export const labelOf: (answer) => string // the chip's text: the label, or 'yes' / 'no'
export const strengthOf: (answer) => number // the chip's %: p(label) for Choice and Score, p(yes) for YesNo
```

```ts
// src/domain/classifierFilter.ts
export const Target = defineTaggedUnion({
  Label: { label }, // Choice: this option; YesNo: 'yes' or 'no'
  AtLeast: { level }, // Score: this level or higher
})
export const ClassifierFilter = Schema.Struct({
  classifierId: ClassifierId,
  target: Target,
  minProbability: Schema.Number, // 0.6 by default
})
export const matches: (filter, verdict) => boolean
// Label: probabilities[label] ≥ min (YesNo: p(yes) or 1 - p(yes))
// AtLeast: the probability mass at or above the level ≥ min
export const describe: (filter, classifier) => string // 'Area: accounting ≥ 60%', 'Priority: high or above ≥ 60%'
```

```ts
// src/domain/classificationInput.ts
export const Input // the Schema above; the `input` of Decision.make
export const isEligible: (message: ChatMessage, chat: Chat) => boolean
export const textOf: (content: MessageContent) => Option<string> // Text, captions, document names
export const build: (
  chat: { name; kind },
  earlier: ReadonlyArray<ChatMessage>,
  message: ChatMessage,
  senderName,
) => Input // every earlier bubble with text, oldest first
export const trim: (
  input: Input,
  tokensOf: (line) => number,
  budget: number,
) => Input // drops the oldest `earlier` entries until the whole input fits
```

```ts
// src/domain/classifierTest.ts
export const Expected = Target // the same shape: a label, or a level or above
export const TestCase = Schema.Struct({
  id,
  classifierId,
  text: Schema.String, // the sample message
  maybeContext: Schema.Option(Schema.String), // earlier lines, optional
  expected: Expected,
  source: Schema.Literals(['Typed', 'FromChat', 'Generated']),
  maybeOutcome: Schema.Option(Outcome), // Passed { answer } | Failed { answer } | Errored { reason }, from the last run; None when the classifier changed since
})
export const passRate: (cases) => Option<{ passed; total }>
```

```ts
// src/domain/classificationRun.ts (run over history)
export const Range = defineTaggedUnion({ Days: { days }, All: {} })
export const Run = Schema.Struct({
  id,
  startedAt,
  range,
  total: Schema.Int,
  done: Schema.Int,
  failed: Schema.Int,
  status: Queued | Running | Done | Stopped,
})
export const distribution: (
  verdicts,
  classifier,
) => ReadonlyArray<{ label; count }> // the report after a run
```

## The store and the worker

**`src/classification/store.ts`**: `ClassificationStore`, a service over the
same `SqlClient` the other stores use (a memory layer for tests), built in
the database resource through the shared memo map so it survives
reconnections like `ChatStore` does. Tables, dialect-neutral:

| Table                      | Columns                                                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `app_classifiers`          | `id PK, data` (the JSON)                                                                                                          |
| `app_verdicts`             | `chat_jid, message_id, classifier_id, version, timestamp, label, strength REAL, data`; PK `(chat_jid, message_id, classifier_id)` |
| `app_classification_queue` | `chat_jid, message_id, timestamp, attempts INT, maybe_error, enqueued_at`; PK `(chat_jid, message_id)`                            |
| `app_classifier_tests`     | `id PK, classifier_id, data`                                                                                                      |
| `app_classification_runs`  | `id PK, data`                                                                                                                     |

`label` and `strength` are copied out of the JSON so the chat-level and
thread-level queries filter in SQL without decoding every row.

The service:

```ts
readonly classifiers: SubscriptionRef<ReadonlyArray<Classifier>>
readonly latestByChat: SubscriptionRef<Record<ChatJid, Record<ClassifierId, Verdict>>> // the chat list's view; DISTINCT ON (chat_jid, classifier_id) ORDER BY timestamp DESC at build, then updated per verdict
saveClassifier, deleteClassifier
enqueue(messages) // eligible ones only; INSERT … ON CONFLICT DO NOTHING
dequeue(limit) // oldest first, attempts < 3
settle(chatJid, messageId, verdicts) // writes the verdicts and deletes the queue row in one transaction, then publishes latestByChat
fail(chatJid, messageId, reason) // attempts + 1, the error kept; the row stays for the next pass (or is left as dead at 3)
verdictsOf(chatJid, messageIds) // for the open thread's page
pending: Effect<number>
tests…, runs…
```

**The projector** gains one fold: every `MessagesUpsert` and on-demand
history chunk that brings eligible messages after `classificationStart`
(stored with the first enabled classifier) calls `enqueue`. The projector
already runs in the session scope and already touches the database, so
the queue fills before the UI even sees the message.

**`src/classification/worker.ts`**: the drain loop, forked in the scope of
a Managed Resource `classification` (`Classification` tag) the root wants
while the database is `Ready`, the engine is `Ready`, at least one
classifier is enabled and the chosen decision model is downloaded. Its
requirements change when any of those do, so it comes online by itself on
boot, which is the "agents come back after the tab closed" behaviour:
nothing to restart, nothing to resume, the queue is the state.

Each pass: `dequeue(8)`; for each row read the message and its context from
`MessageStore.list(chatJid, { before, limit })`, build and trim the
`Input` (token counts through `TransformersTokenizer` on the same engine,
cached per text), run `DecisionModel.decideSettled(definition, { input })`
(settled, so one classifier whose options overflow kev's branch does not
void the others), map the answers to `Verdict`s and `settle`. A thrown engine error marks the row
with `fail`. The loop sleeps while the queue is empty and wakes on a
`PubSub` the store publishes to from `enqueue`. The model stays resident
for the resource's life (`Residency.hold` inside the provider) and is
released with it. The root Model keeps `ClassificationState = Off | Idle |
Working { pending } | Failed { reason }` for the shell's status icon.

A "run over history" is a `Run` row plus a bulk `enqueue` of the eligible
messages in range (paged out of `MessageStore` per chat); its progress is
`total - pending`. Stopping a run deletes its queue rows. Re-running a
classifier after an edit is the same thing filtered to messages whose
verdict for that classifier is stale.

### Why not `effect/workflow` now

Effect v4 has `Workflow`, `Activity` and `DurableDeferred`, but the only
durable engine is `ClusterWorkflowEngine`, which needs `Sharding` and
`MessageStorage` from `SingleRunner.layer` over a `SqlClient` and a
`Digest`. PGlite speaks Postgres, so the SQL would work; the cost is the
cluster runtime (shard polling, snowflake ids, entity mailboxes) inside a
browser tab, unproven there, for a job whose durability a reconciled queue
already gives. The MVP keeps the door open: a job has an idempotency key
(`chatJid/messageId/classifier-set-version`), the verdict write is its only
side effect, and the worker is one function that a `Workflow` can wrap
later. The automations (classify → notify the owner → wait for a human →
bridge the conversation) are multi-step and wait on people; that is where
`DurableDeferred` pays for the cluster layer, and the time to evaluate
`SingleRunner` over PGlite.

## The settings UI

A new settings section, **Classifiers**, next to Models and WhatsApp.

| URL                                  | Shows                                                    |
| ------------------------------------ | -------------------------------------------------------- |
| `/settings/classifiers`              | The list, the model picker, the pending count            |
| `/settings/classifiers/new`          | The editor for a fresh classifier                        |
| `/settings/classifiers/<id>`         | The editor: Define tab                                   |
| `/settings/classifiers/<id>/tests`   | The Tests tab                                            |
| `/settings/classifiers/<id>/history` | The Run over history tab and the last run's distribution |

**The list**: one `Item` per classifier: name, a kind badge (`One of a
list`, `A scale`, `Yes or no`), the enabled `Switch`, the test pass rate
(`14 of 16 pass`), and a stale notice when verdicts lag the version
(`312 messages scored with the previous version · Re-run`). Above it the
model `Select` (kev 0.6B or kev 4B, whichever are downloaded; "Download
one" linking to the Models page when neither is), the status line
(`Working · 42 pending`, `Idle`, `Off: enable a classifier`) and `New
classifier`.

**The editor, Define tab**: one form, three parts, the try-it panel beside
it (below it at phone width).

1. **The question.** `Name` (short; the chip and the filter use it) and
   `Question`, a textarea with the hint "Ask about _message_, as a
   question: _Which part of the business is message for?_ _Does message
   need a person to answer today?_". kev scores a question far better
   than a statement (on the provider's angry-ticket test, 0.14 against
   0.5 for the same idea as a statement), so the hint is not decoration.
   The question, the labels and the descriptions go in the language of
   the messages: Spanish criteria beat their English translation on the
   spike's yes/no question (19 against 14 of 20).
2. **The kind of answer.** A `RadioGroup` of three cards, each one
   sentence of the typesafe.ai guidance: _One of a list: the answer is one
   of options you name, with no order between them._ _A level on a scale:
   the answer sits on a spectrum you describe level by level._ _Yes or no:
   a clean question where the probability itself is the signal._ Under the
   chosen card, its editor:
   - **One of a list**: an option list, each row a `label` input and a
     `description` input, remove on the right, `Add option` below, and a
     note instead of a catch-all checkbox: "Don't add an _other_ option:
     the model tends to pick it. Messages that fit none get a low
     probability on every option, and the filter's minimum leaves them
     out." A label that reads as a catch-all (`other`, `otro`, `none`,
     `ninguno`) gets an inline warning.
   - **A level on a scale**: the same rows, ordered lowest to highest,
     with move up / move down (drag and drop as a later polish) and
     "lowest" / "highest" captions on the ends, at most five levels, and
     a note: "Three levels score better than five. If a yes/no says the
     same thing (_does this need an answer today?_), it scores better
     still."
   - **Yes or no**: two optional textareas, "What a yes looks like" and
     "What a no looks like".
     Switching kinds keeps what was typed in the other kinds until the
     classifier is saved, so a wrong click costs nothing.
3. **Save.** `Save` (disabled until valid, the issues listed under the
   fields), `Enabled` and `Show in chat` switches, and when the version
   changes, a one-line note: "Saving changes the question; earlier
   verdicts will be marked stale."

**The try-it panel**: a textarea with a sample message (and a collapsed
"Earlier messages" textarea for context, one `from: text` line each),
`Try`, and the result: the winning answer in large type with its
probability, then a bar per option (`Progress` rows) with the
percentages, and the confidence underneath. A `Disclosure` shows the
exact state kev read, rendered as the worker renders it, so the person
sees what the model saw. It runs the unsaved definition, so the person
tunes descriptions and sees the bars move. Without a downloaded kev the
panel says so and links to Models. The engine busy with a chat reply
queues behind it; the panel shows a spinner.

**The Tests tab**: a `Table` of cases: the text (and a context marker),
the expected answer, the last outcome (a green check with the probability,
a red cross with what the model said instead, or a dash). Rows are added
three ways:

- **Type one**: text and the expected answer (a `Select` over the options,
  or yes/no, or "level or above").
- **From a chat**: the thread's message menu gets "Use as test example",
  which opens a small `Dialog` to pick the classifier and the expected
  answer; the context is filled from the real thread. This is also how the
  person corrects a wrong verdict they see in a chat.
- **Generate with AI**: a `Dialog` that asks how many per answer (default 3) and uses the downloaded language model with `generateObject` over
  `Schema.Array(Schema.Struct({ text, expected }))`: the prompt carries the
  question, the options and descriptions, the business description the
  person gives once on the Classifiers page ("a dental clinic in Buenos
  Aires; patients write in Spanish"), and asks for realistic WhatsApp
  messages in that language. Generated rows arrive unchecked in a review
  list; the person keeps or drops each before they join the table.
  SmolLM2 produces thin examples; Qwen3 0.6B is usable; Gemma 4 is good.
  The dialog says which model it will use.

`Run all` scores every case through the same `decide` the worker uses and
fills the outcomes; the pass rate shows on the list. Outcomes clear when
the classifier's version changes.

**The History tab**: `Range` (`Last hour`, `Last 6 hours`, `Last day`,
`Last week`, `Last month`, `Everything`),
the count of eligible messages in range and a rough time estimate from the
last pass's duration, `Run`. While a run is under way, a `Progress` bar
with `done of total`, `Stop`. When done, the distribution: a row per
answer with the count and a bar, and the row opens the chat list filtered
to that answer, which is the eyeball test: "is what landed in _accounting_
what I meant?"

## The chat UI

- **Chat list**: the filter bar keeps `All · Unread · Groups · Archived`
  and adds a `Filter` button opening a `Popover`: a `Select` of
  classifiers, then the target (an option, a level or above, yes or no)
  and a `Slider` for the minimum probability (60% by default). An active
  filter shows as a dismissable chip (`Area: accounting ≥ 60%`) and rows
  that match show the verdict chip. The chat matches when its latest
  verdict for that classifier matches (`latestByChat`), so the list stays
  a pure function of the directory and the store's snapshot, as it is now.
  The filter lives in the list `Model` next to `query` and `filter`.
- **Thread**: a chip row under an incoming bubble for every classifier
  with `showsInChat`, `Accounting 82% · Urgent 71%`, a `Tooltip` with the
  full distribution. The thread loads verdicts for its page with
  `verdictsOf` and receives live ones through a `verdicts` subscription on
  the store. With a list filter active, the thread's header gets `Next
match` which scrolls to the next message that matches. The message menu
  gets `Use as test example`.
- **Shell**: a third status icon for classification (`tags`): grey when
  off, green while idle, spinning while working, red on failure, with the
  pending count in the tooltip.

## Model and language

The model is one setting (`settings.classification.modelId`), one of the
two kev entries of the catalogue: kev 0.6B (335 MB, the default, a pass
in well under a second on WebGPU) or kev 4B (2.3 GB, the accurate one,
for a capable GPU). Both take the same JSON state and the same questions,
so switching is a setting and a re-run, nothing else. The pipeline codes
against `DecisionModel`, so another decision model that serves the
TypeSafe shape would plug in, but nothing is designed around one.

kev is Qwen3-Base with a pointer head, and Qwen3 was pretrained on
Spanish. The spike (above) showed kev 0.6B handles Spanish messages,
questions and labels: a choice without a catch-all and a described
yes/no are reliable enough to build on, a scale is usable within one
level. The Tests tab keeps measuring this on the person's own messages.
The language-model fallback (`generateObject` with the options as an
enum; slower, multilingual) stays out of the MVP; it would slot in behind
the same `Classifier` and `Verdict` types if a real-message run says
otherwise.

## Milestones

Each one is usable on its own and lands as its own branch.

0. **Spike (no code in the app)**: done on synthetic Spanish messages, see
   "What the spike found". Settled: Spanish questions, the JSON state with
   context, no catch-all option, yes/no over scales where possible, kev
   0.6B is enough to start. Still owed: the same run on twenty real
   messages from the person's chats, which the Tests tab will make routine.
1. **Pipeline**: done (`web: classify incoming messages…`). The domain
   modules, the store with its three tables, the projector fold, the
   worker, the shell icon and the chips in the thread, with the fixture's
   three classifiers seeded into an empty store. Where it departs from the
   text above: the worker is a root subscription (gated on the engine, the
   database and ownership) rather than a Managed Resource, since nothing
   else needs a handle to it and a subscription already comes and goes with
   its dependencies; a page's verdicts ride with the page (`LoadMessages`
   reads them) rather than through a second command; and the chips put the
   distribution in a title, the tooltip waits for the builder slice. The
   context budget is counted in characters for now, not tokens. Verified in
   the browser up to the worker waiting for the model (the Claude pane
   cannot cache a 335 MB file); the drain was proven by the store and
   worker tests.
2. **Builder**: done (`web, ui: write classifiers in the browser`).
   The Classifiers section at `/settings/classifiers`: the list (name, kind,
   the enabled switch, the worker's status line, a stale notice with
   `Re-run` that queues the messages whose verdict lags the version), the
   editor at `/new` and `/<id>` (the Define form with the three kinds, the
   enabled and show-in-chat switches, delete with confirmation) and the
   try-it panel beside it, which scores the unsaved definition on a sample
   message with its context and shows the distribution, the confidence and
   the exact state kev read. Saving a changed question or kind bumps the
   version; the fixture is no longer seeded, so a fresh browser starts with
   no classifiers and the list says so. Where it departs from the text
   above: the model picker is not there yet (the worker scores with kev
   0.6B; the picker needs a setting store and comes with a later slice),
   and the Tests and History tabs wait for milestone 4, so the editor has
   no tab strip. `app_verdicts` gained a `key` column so a re-run can name
   a message again (group messages carry a participant the id alone does
   not).
3. **Navigation**: done (`web/chat: navigate the chats by their verdicts`).
   `ClassifierFilter` in the domain, `latestByChat` on the store, the
   `Filter` popover on the chat list (classifier, target, minimum as a
   slider) with the filter chip and the verdict badge on the rows that
   match, `Next match` in the thread's header with the current match
   ringed, and the chips' distribution in a `Tooltip`. Where it departs
   from the text above: `matches` takes the classifier's kind as well,
   since the mass "at or above a level" needs the levels' order and a
   verdict does not carry it; the list's `SelectedClassifier` carries the
   classifier rather than its id, so the list `Model` needs no classifiers
   of its own; and `Next match` walks newest to oldest and wraps, with a
   "2 of 5" count beside it. Verified in the browser with a directory,
   classifiers and verdicts staged through the devtools (the pane has no
   linked account): the filter, the badges, the stepping and the ring.
4. **Tests and history**: done. The editor of a stored classifier gains a
   tab strip: Define, Tests (`/tests`) and History (`/history`), each tab
   an address. The Tests tab keeps cases (the text, optional earlier lines,
   the expected answer, where it came from) in `app_classifier_tests`,
   adds typed ones, and `Run all` scores every case with one load of kev
   through the worker's `decide`; an outcome remembers the version it ran
   under, so an edited question reads as not run until the next run, and
   the list shows the pass rate (`14 of 16 pass`). A thread's incoming
   message gets `Use as test example` (a hover button on the bubble, a
   dialog for the classifier and the answer), with the last twelve lines
   of the thread as its context. The History tab counts the eligible
   messages of a range (an hour up to a month, or everything) that the classifier
   has not scored at its current version, queues them under a run id (a
   `run_id` column on the queue, so progress is the run's rows left and
   Stop deletes them), polls the progress every second, and once the run
   is over reads the distribution of the answers over the range, each row
   a link to `/chat?classifier=<id>&target=<key>`, which opens the chat
   list with that filter at the default 60%. Where it departs from the
   text above: a run queues messages for every enabled classifier (the
   worker scores them all), but skips the ones the tab's classifier has
   already scored; the time estimate is a constant half a second a
   message, since the worker does not measure its passes yet; the model
   picker is still not there (milestone 5 brings the settings store it
   needs); the Generate with AI way of adding cases waits for milestone 5.
5. **Synthetic examples**: done (`web, ui: generate test cases and choose the
decision model`). The app's first settings of its own (`AppSettings`:
   `classification.modelId` and `business.description`) in a `SettingsStore`
   over one `app_settings` row of the same PGlite database; the Classifiers
   page shows them above the list as a card: the decision model `Select`
   over the downloaded kev entries (the chosen one listed even when it is
   not, "Download one on the Models page" when none is) and the business
   textarea with Save. The worker follows the setting and switches models
   when it changes; the try-it panel and Run all read it when they run, and
   their "not downloaded" alerts name the model. The Tests tab's "Generate
   with AI" dialog asks how many per answer (3), says which language model
   it will use (the best downloaded of Gemma 4, Qwen3 0.6B, SmolLM2 360M,
   with a link to the Models page when none is), briefs it with the
   question, the answers with their descriptions and the business, and
   lists what came back as unchecked candidates to keep or drop before they
   join the table with source `Generated`. Where it departs from the text
   above: the structured output is `{ examples: [{ text, expected }] }`
   rather than a bare array, since the provider's constrained decoding and
   a small model both keep to an object root better; a generated case for a
   scale expects its exact level (`Label`), not "that level or above"; and
   the model picker saves on change while the description has a Save
   button. Verified in the browser: the settings card and its persistence
   across a reload, the dialog without a language model, and the review
   list through to the table with candidates staged through the devtools
   (the pane cannot cache a model's files); the generation itself is
   covered by the Command's test against the provider with a scripted
   client.

## Left out of the MVP, on purpose

- Automations (delegate to an agent, message the owner, bridge to a
  human) and with them `effect/workflow`.
- Classifying the person's own messages; a per-chat opt-out; per-chat
  context such as a customer's history.
- Bursts as a unit; voice-note transcription; images beyond their caption.
- A language-model backend for classifiers (unless milestone 0 says it is
  needed), and any support for open-jev's plain-text, 256-token states.
- Learning from corrections beyond keeping them as test cases.
