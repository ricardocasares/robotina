import { Layer } from 'effect'
import { Runtime } from 'foldkit'

import { DownloadBus } from './ai/download'
import { Flags, flags, init } from './main'
import { managedResources } from './managedResource'
import { Message } from './message'
import { Model } from './model'
import { subscriptions } from './subscription'
import { update } from './update'
import { view } from './view'
import { MediaCache } from './whatsapp/mediaCache'

const application = Runtime.makeApplication({
  Model,
  Flags,
  init,
  update,
  view,
  subscriptions,
  resources: Layer.mergeAll(DownloadBus.layer, MediaCache.layer),
  managedResources,
  container: document.getElementById('root'),
  routing: {
    onUrlRequest: request => Message.ClickedLink({ request }),
    onUrlChange: url => Message.ChangedUrl({ url }),
  },
  devTools: {
    Message,
  },
})

Runtime.run(application, { flags })
