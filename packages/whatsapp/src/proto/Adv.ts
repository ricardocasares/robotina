import * as Protobuf from '../Protobuf'

/** Account/device identity messages exchanged while pairing, from `WAProto.proto`. */

export const ADVEncryptionType = {
  E2EE: 0,
  HOSTED: 1,
} as const
export type ADVEncryptionType =
  (typeof ADVEncryptionType)[keyof typeof ADVEncryptionType]

export const ADVSignedDeviceIdentityHMAC = Protobuf.message(
  'ADVSignedDeviceIdentityHMAC',
  {
    details: Protobuf.bytes(1),
    hmac: Protobuf.bytes(2),
    accountType: Protobuf.enum_(3, ADVEncryptionType),
  },
)
export type ADVSignedDeviceIdentityHMAC = Protobuf.Type<
  typeof ADVSignedDeviceIdentityHMAC
>

export const ADVSignedDeviceIdentity = Protobuf.message(
  'ADVSignedDeviceIdentity',
  {
    details: Protobuf.bytes(1),
    accountSignatureKey: Protobuf.bytes(2),
    accountSignature: Protobuf.bytes(3),
    deviceSignature: Protobuf.bytes(4),
  },
)
export type ADVSignedDeviceIdentity = Protobuf.Type<
  typeof ADVSignedDeviceIdentity
>

export const ADVDeviceIdentity = Protobuf.message('ADVDeviceIdentity', {
  rawId: Protobuf.uint32(1),
  timestamp: Protobuf.uint64(2),
  keyIndex: Protobuf.uint32(3),
  accountType: Protobuf.enum_(4, ADVEncryptionType),
  deviceType: Protobuf.enum_(5, ADVEncryptionType),
})
export type ADVDeviceIdentity = Protobuf.Type<typeof ADVDeviceIdentity>

export const ADVKeyIndexList = Protobuf.message('ADVKeyIndexList', {
  rawId: Protobuf.uint32(1),
  timestamp: Protobuf.uint64(2),
  currentIndex: Protobuf.uint32(3),
  validIndexes: Protobuf.repeated(Protobuf.uint32(4)),
  accountType: Protobuf.enum_(5, ADVEncryptionType),
})
export type ADVKeyIndexList = Protobuf.Type<typeof ADVKeyIndexList>

export const ADVSignedKeyIndexList = Protobuf.message('ADVSignedKeyIndexList', {
  details: Protobuf.bytes(1),
  accountSignature: Protobuf.bytes(2),
  accountSignatureKey: Protobuf.bytes(3),
})
export type ADVSignedKeyIndexList = Protobuf.Type<typeof ADVSignedKeyIndexList>
