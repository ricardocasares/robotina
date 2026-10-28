import * as TransformersEngine from '../../../src/TransformersEngine'
import * as TransformersWorkerRunner from '../../../src/TransformersWorkerRunner'

TransformersWorkerRunner.runServiceWorker(TransformersEngine.layer, {
  skipWaiting: true,
  claimClients: true,
})
