import { Option } from 'effect'

import { type Classifier, Kind } from '../domain/classifier'

/**
 * The three questions of the milestone 0 spike, in the shape that scored
 * best on kev (a choice without a catch-all, a described yes/no). The store
 * and worker tests save them; the app seeds nothing, since the person
 * writes their own classifiers in the settings.
 */
export const FIXTURE_CLASSIFIERS: ReadonlyArray<Classifier> = [
  {
    id: 'area',
    name: 'Área',
    question: '¿A qué área del negocio corresponde message?',
    kind: Kind.Choice({
      options: [
        {
          label: 'contabilidad',
          maybeDescription: Option.some(
            'Facturas, pagos, comprobantes, reembolsos, impuestos, gastos',
          ),
        },
        {
          label: 'soporte',
          maybeDescription: Option.some(
            'Problemas técnicos, errores, cómo usar el producto',
          ),
        },
        {
          label: 'ventas',
          maybeDescription: Option.some(
            'Precios, planes, cotizaciones, demos, clientes nuevos',
          ),
        },
      ],
    }),
    isEnabled: true,
    showsInChat: true,
    hue: 200,
    version: 1,
    updatedAt: 0,
  },
  {
    id: 'urgent',
    name: 'Urgente',
    question: '¿Hay que responder message hoy mismo?',
    kind: Kind.YesNo({
      maybeYes: Option.some(
        'Hay plazos, pérdidas o reclamos en juego, o lo pide para hoy',
      ),
      maybeNo: Option.some('Puede esperar uno o más días sin problema'),
    }),
    isEnabled: true,
    showsInChat: true,
    hue: 200,
    version: 1,
    updatedAt: 0,
  },
  {
    id: 'needs-human',
    name: 'Necesita persona',
    question:
      '¿message necesita que una persona del equipo intervenga personalmente?',
    kind: Kind.YesNo({
      maybeYes: Option.some(
        'Pide hablar con alguien, reclama con enojo, o toca una decisión que sólo el dueño puede tomar (precios, legal, quejas)',
      ),
      maybeNo: Option.some(
        'Una respuesta automática o un asistente puede resolverlo',
      ),
    }),
    isEnabled: true,
    showsInChat: true,
    hue: 200,
    version: 1,
    updatedAt: 0,
  },
]
