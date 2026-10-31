/**
 * Reference vectors for app-state sync, as hex.
 *
 * Generated once with a throwaway Bun script (not committed). The key
 * expansion, LT-hash and MAC vectors come from `whatsapp-rust-bridge` 0.5.5,
 * the WebAssembly module Baileys v7 delegates them to (`expandAppStateKeys`,
 * `LTHashAntiTampering.subtractThenAdd`, `generateContentMac`,
 * `generateIndexMac`, `generateSnapshotMac`, `generatePatchMac`); the
 * snapshot and patch MACs were cross-checked against Node's `crypto`. The
 * protobuf encodings come from `protobufjs` (8.8.1) loading `WAProto.proto`
 * from the vendored Baileys (`.repos/baileys/WAProto/WAProto.proto`).
 *
 * `seq(n, start)` below means `n` bytes counting up from `start`.
 */

/** `seq(32, 0x30)`: the 32-byte app-state key the phone shares. */
export const keyData =
  '303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4f'

/** `keyData` expanded with HKDF (`"WhatsApp Mutation Keys"`, 160 bytes). */
export const expandedKeys = {
  indexKey: '008f723c49ffe2a58135750f2e3183edcaef6b407172ce92fbdd3dbca25f1053',
  valueEncryptionKey:
    'fbe8180ceea34170562de43972dc4be02ef3a28eb9c5150172709c1f0650a9d4',
  valueMacKey:
    '308c184e15bcadf52d27ee0c814e6abb01e434f1b2136090f99b4dee8e60edd0',
  snapshotMacKey:
    '52d4ec5f2fbecdcffda19d6684a335e67187d1db47106dab73978f371b99961f',
  patchMacKey:
    '294a31b77613bb7cdb1233b0e4d991c484c05756c65c3cfc0871442223ba65df',
}

/** LT-hash: `h1 = add(zero, [a])`, `h2 = add(h1, [b])`, `h3 = subtractThenAdd(h2, [a], [c])`. */
export const ltHash = {
  a: 'a0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3b4b5b6b7b8b9babbbcbdbebf',
  b: 'b0b1b2b3b4b5b6b7b8b9babbbcbdbebfc0c1c2c3c4c5c6c7c8c9cacbcccdcecf',
  c: 'c0c1c2c3c4c5c6c7c8c9cacbcccdcecfd0d1d2d3d4d5d6d7d8d9dadbdcdddedf',
  h1: 'b95ef84478853fbad2289cd27a2ed1a574798a36ee9cbbcd45dca88611ace4313c28e66a316a67955926c208f72cb28937545f829f317836c83e298f4e84ce272c939714033f23dbb07815d7f4ad9e0530cd2b655474e3cc04d062bf27d034a43699884a8d980a11ac54559d9123bd4a6395463fdd987f334edbdaa21847c293',
  h2: 'd8b7554da98fd7b177739c4ba680b2940a8f43d787b6b022040adb4e61ddfeb4c2815e6dccfd1b5b91f22561f169cda5f5a79f328bac0515cc9d69d621d63aae0b17c019e2ced87ac30e7751766677a5128a8b4aabcd4fa7b011c3485284103067baaa7e49af6c64248be7532ace7ddb70f781f1eca4bb3722c0563f0c747aa0',
  h3: 'a1e0fda3a227dc9fb901bb00002070b2c1a1507786e3126daff4231a8a873f6a3fe0d9fbb36fda56a49b8a8323f3214b8d44c48c7a3ccff34e97f645ce6e10281b07bcfc0f4804e73d99cebc6c5d74c9b840a63f7f97952877bdeca19b5299dc2ed4d181754dc13d2b5ec6245e4cfd80563e8fe166fcbe9971f31155b55a0d44',
}

/**
 * The MACs, under `expandedKeys`, with key id `010203`. The value MAC's
 * operation byte is 0x01 for SET and 0x02 for REMOVE (Baileys' `generateMac`,
 * whatsmeow's `generateContentMAC`); the bridge's `generateContentMac` takes
 * that byte itself as its `operation` argument, so `contentMacSet` is its
 * result for `operation = 1` and `contentMacRemove` for `operation = 2`.
 */
export const macs = {
  keyId: '010203',
  /** `seq(40, 0x10)`. */
  data: '101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f3031323334353637',
  contentMacSet:
    'ddfd03cbc9fa666fb606a3863635ab67b5facd8196ff8f6efdd3af88cc5d1c3e',
  contentMacRemove:
    'aafbd661750d05fa6dffe6cbf40b7c7f50de2528f8d05394929e6b5f81e10e76',
  /** `["archive","5511999998888@s.whatsapp.net"]` as UTF-8. */
  index:
    '5b2261726368697665222c223535313139393939393838383840732e77686174736170702e6e6574225d',
  indexMac: '51a7b28f999a8018da27af625b67210d1e8265548c1187a09dda23b46a81edc4',
  /** Over `ltHash.h3`, version 7, collection `regular_high`. */
  snapshotMac:
    '5e9457a7b891ba6e7b7c718815395b1a2ca24982bfb2e6aa812a3622b18969ef',
  /** Over snapshot mac `seq(32, 0x50)`, value macs `seq(32, 0x60)` and `seq(32, 0x70)`, version 8, `regular_low`. */
  patchMac: 'd5d72969c31d7f429e8d73821702800c5fe270a9837e4d6769298a4e1310c2d1',
}

/** `SyncActionData`: an archive action with a one-message range, version 3. */
export const syncActionDataArchive =
  '0a2a5b2261726368697665222c223535313139393939393838383840732e77686174736170702e6e6574225d124308fbd095ffbc318a0139080112350880e2cfaa061a2d0a250a1c3535313139393939393838383840732e77686174736170702e6e657410001a034142431080e2cfaa061a002003'

/** `SyncActionData`: a mute until 1700086400000 ms. */
export const syncActionDataMute =
  '0a275b226d757465222c223535313139393939393838383840732e77686174736170702e6e6574225d121208e8d795ffbc3122090801108088afa8bd311a002003'

/** `SyncActionData`: a contact with a full name, first name and LID, no padding. */
export const syncActionDataContact =
  '0a2a5b22636f6e74616374222c223535313139393939393838383840732e77686174736170702e6e6574225d122f08d0df95ffbc311a260a0b426f62204578616d706c651203426f621a123938373635343332313039383736406c69642003'

/** `SyncdPatch` version 8 with a SET and a REMOVE mutation, device index 2. */
export const syncdPatch =
  '0a02080812730800126f0a220a20606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f12420a40707172737475767778797a7b7c7d7e7f808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9fa0a1a2a3a4a5a6a7a8a9aaabacadaeaf1a050a0301020312630801125f0a220a20808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f12320a30909192939495969798999a9b9c9d9e9fa0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3b4b5b6b7b8b9babbbcbdbebf1a050a030102032220505152535455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6f2a205152535455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6f7032050a030102034002'

/** `SyncdPatch` version 9 whose mutations are an external blob. */
export const syncdPatchExternal =
  '0a0208091a8e010a201112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f3012232f762f7436322e312d32342f6170702d73746174653f6363623d31312d34266f683d7820d2092a2012131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f30313220131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132222052535455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6f70712a20535455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6f70717232050a03010203'

/** `SyncdSnapshot` version 5 with one record. */
export const syncdSnapshot =
  '0a020805126f0a220a20606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f12420a40707172737475767778797a7b7c7d7e7f808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9fa0a1a2a3a4a5a6a7a8a9aaabacadaeaf1a050a030102031a205455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6f7071727322050a03010203'

/** `SyncdMutations` with one REMOVE mutation. */
export const syncdMutations =
  '0a630801125f0a220a20808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f12320a30909192939495969798999a9b9c9d9e9fa0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3b4b5b6b7b8b9babbbcbdbebf1a050a03010203'

/** `Message{ protocolMessage{ APP_STATE_SYNC_KEY_SHARE } }` with one key. */
export const keyShareMessage =
  '624310063a3f0a3d0a050a0301020312340a20303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4f1209080710011a030001031880d095ffbc31'

/** `Message{ protocolMessage{ APP_STATE_SYNC_KEY_REQUEST } }` for keys `010203` and `040506`. */
export const keyRequestMessage = '62121007420e0a050a030102030a050a03040506'

/** `Message{ protocolMessage{ APP_STATE_FATAL_EXCEPTION_NOTIFICATION } }`. */
export const fatalExceptionMessage =
  '6222100a521e0a0c726567756c61725f686967680a07726567756c61721080d095ffbc31'
