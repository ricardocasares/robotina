import type { Architecture, Device, Dtype, ModelSpec, Task } from '../Protocol'

/**
 * The loading options the provider modules accept in their `Config`, a subset
 * of `ModelSpec` without the identity fields.
 */
export interface SpecConfig {
  readonly device?: Device | undefined
  readonly dtype?: Dtype | Readonly<Record<string, Dtype>> | undefined
  readonly revision?: string | undefined
  readonly subfolder?: string | undefined
  readonly modelFileName?: string | undefined
  readonly useExternalDataFormat?: boolean | number | undefined
  readonly architecture?: Architecture | undefined
}

/**
 * Builds the `ModelSpec` for a model id and config, leaving out the keys that
 * are `undefined` so `modelKey` stays stable whichever way the config was
 * spelled.
 */
export const toSpec = (
  modelId: string,
  task: Task,
  config: SpecConfig,
): ModelSpec => ({
  modelId,
  task,
  ...(config.device === undefined ? {} : { device: config.device }),
  ...(config.dtype === undefined ? {} : { dtype: config.dtype }),
  ...(config.revision === undefined ? {} : { revision: config.revision }),
  ...(config.subfolder === undefined ? {} : { subfolder: config.subfolder }),
  ...(config.modelFileName === undefined
    ? {}
    : { modelFileName: config.modelFileName }),
  ...(config.useExternalDataFormat === undefined
    ? {}
    : { useExternalDataFormat: config.useExternalDataFormat }),
  ...(config.architecture === undefined
    ? {}
    : { architecture: config.architecture }),
})
