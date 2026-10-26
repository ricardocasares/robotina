/**
 * Group metadata: the IQ that asks for it and the parser for the answer.
 *
 * ```
 * <iq to=group type=get xmlns=w:g2><query request=interactive/></iq>
 * ->
 * <iq type=result>
 *   <group id subject creator addressing_mode ...>
 *     <participant jid [lid] [type=admin|superadmin]/>...
 *   </group>
 * </iq>
 * ```
 *
 * Pure functions over `BinaryNode`s; `WhatsAppClient` sends the query and
 * caches the result. Only what messaging needs is kept: the id, the subject,
 * the creator, how members are addressed and the member list.
 *
 * @module
 */
import { Option, Result } from 'effect'

import { child, children, errorOf, node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import * as Jid from './Jid'
import { MessageError } from './Messages'

/** One member of a group. */
export interface GroupParticipant {
  /** The member's JID as the group lists it (a phone number or LID JID). */
  readonly id: string
  /** The LID of a member listed by phone number, when the server says so. */
  readonly lid?: string
  readonly admin?: 'admin' | 'superadmin'
}

export interface GroupMetadata {
  /** Always a full `@g.us` JID, even when the server sent the bare id. */
  readonly id: string
  readonly subject: string
  /** The creator of the group, without a device suffix. */
  readonly owner?: string
  /**
   * `lid` when the group addresses its members by LID, which also decides the
   * identity our sender key is filed under. `pn` otherwise.
   */
  readonly addressingMode: 'pn' | 'lid'
  readonly participants: ReadonlyArray<GroupParticipant>
}

const invalid = (detail: string): Result.Result<never, MessageError> =>
  Result.fail(new MessageError({ reason: 'InvalidStanza', detail }))

/** The query for the full metadata of one group. */
export const metadataQuery = (groupJid: string): BinaryNode =>
  node('iq', { to: groupJid, type: 'get', xmlns: 'w:g2' }, [
    node('query', { request: 'interactive' }),
  ])

const adminOf = (type: string | undefined): GroupParticipant['admin'] =>
  type === 'admin' || type === 'superadmin' ? type : undefined

const participantOf = ({
  attrs,
}: BinaryNode): Option.Option<GroupParticipant> => {
  const { jid, lid, type } = attrs
  if (!jid) return Option.none()
  const admin = adminOf(type)
  return Option.some({
    id: jid,
    ...(lid && Jid.isLid(lid) ? { lid } : {}),
    ...(admin === undefined ? {} : { admin }),
  })
}

/**
 * Reads the `<group>` of a metadata result. A bare id (`1203630000`) becomes a
 * `@g.us` JID. An `<error>` child, a missing `<group>` or a missing id fail
 * with `InvalidStanza`; participants without a `jid` are skipped.
 */
export const parseMetadata = (
  result: BinaryNode,
): Result.Result<GroupMetadata, MessageError> => {
  const group = child(result, 'group')
  if (Option.isNone(group)) {
    const failure = errorOf(result)
    return Option.isSome(failure)
      ? invalid(
          `group metadata: error ${failure.value.code} ${failure.value.text}`,
        )
      : invalid('group metadata: missing <group>')
  }
  const { id, subject, creator, addressing_mode: mode } = group.value.attrs
  if (!id) return invalid('group metadata: missing group id')
  const owner = creator ? Jid.normalizeUser(creator) : ''
  return Result.succeed({
    id: id.includes('@') ? id : Jid.encode(id, 'g.us'),
    subject: subject ?? '',
    ...(owner === '' ? {} : { owner }),
    addressingMode: mode === 'lid' ? 'lid' : 'pn',
    participants: children(group.value, 'participant').flatMap(member =>
      Option.toArray(participantOf(member)),
    ),
  })
}
