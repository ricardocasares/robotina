/**
 * Noise handshake vector. Everything below was produced by a throwaway script
 * (never committed) that is an independent line-by-line port of the client in
 * Baileys' `src/Utils/noise-handler.ts` (`makeNoiseHandler` and its
 * `processHandshake`) plus the mirrored server, written on `node:crypto`
 * (AES-256-GCM, SHA-256, HMAC for a hand-rolled HKDF) and `curve25519-js`
 * (X25519 and the XEdDSA signatures of the certificate chain). It shares no
 * code with `src/Noise.ts`; `Noise.test.ts` replays the inputs through ours
 * and expects the same bytes.
 *
 * Inputs: the static key pairs, the two ephemeral private-key seeds (the
 * bytes `Curve.generateKeyPair` draws from the `Crypto` service), the
 * certificate chain (root -> intermediate -> leaf over `serverStatic`) and the
 * client payload. Outputs: the three handshake messages and the first two
 * transport frames in each direction, in hex.
 */
export const noiseVector = {
  rootPublicKey:
    'dba2d44a327adf345c690c56eb46a295da03a2cc0ff0cec8459c0b1661a2832b',
  clientStatic: {
    privateKey:
      'b008e1a37fcd9a5a77c131e818675a110979ec2897d5b60f5abd1e4610818c5b',
    publicKey:
      'a0f20dcf604cf85c304bbdb8375e2b642c6e55e3d623dc543d1de613f49a9d04',
  },
  serverStatic: {
    privateKey:
      '50ed7ee8405c030733f115f6aaee8995f593db3ab7649fcdd5c08ccd72de7667',
    publicKey:
      '38906ff3d48166ad79a1e76b5108ed29f53e48dfe5f6ea3ca579a7442d34010b',
  },
  clientEphemeralSeed:
    '2e8914a4898b7d88e7492dc3c40e138ccd429908b2d68d902e158159956dc5b8',
  serverEphemeralSeed:
    '1871079d4feba4c23dd0c7afab630b2928885c6205002babd9eca4672026276d',
  clientEphemeralPublicKey:
    '54c22138143dbdbc9723b779ae9e04b3e30bd9410da9aaf2768662ee89ad292e',
  serverEphemeralPublicKey:
    '113c466c443328aec0df86446f95e5773f7ce486565d6f298317e58a3a66e31a',
  certificateChain:
    '0a6a0a26080210011a2038906ff3d48166ad79a1e76b5108ed29f53e48dfe5f6ea3ca579a7442d34010b1240a1bd4b51908bc5906ff892f3dc8f85d99fc1996e5f90da7d8fa85f1d716e29a6e75250e730f2d6021e1842650c5c46b828afc70ff03780fb82b9c17be7b53088126a0a26080110001a20c1352bd6cd018ad48bc6f889845ea3ed7e196cbe1885ae078ee7b9b05478e43e12404ea1d5b11b1a77d9b5eecb5daa5f9e12047aa406e490688285f4f9e1aa5099ed69d265f54527186afbba632ee571f8e78751e7ca30acfe39816f3f17bc4e2a89',
  clientPayload:
    '7768617473616269206e6f69736520766563746f723a20636c69656e74207061796c6f6164',
  clientHello:
    '12220a2054c22138143dbdbc9723b779ae9e04b3e30bd9410da9aaf2768662ee89ad292e',
  serverHello:
    '1abf020a20113c466c443328aec0df86446f95e5773f7ce486565d6f298317e58a3a66e31a123010bbf8fc740878a6873e2fd9e1a548de801d35187178035b6e3fb17dccf9ecbb830f9001fdb45122da951677951cba301ae8015639be705f788a81acf01b4c79e34f8ee5db3c95e5fcb3862a6e593e5af107195a3b7542d64c22df6c766fd29d7c349a9b95390a17be44d20b161d228348840561388e7b5887c58eb878c039a8b7ffd6cf6ff8d76bec920485cc5f2ed93cb38f6e0aa832cf7c6b5096647038ddac8a90e9a3946ebb0c092a2216f7be70e615fb41c90c4060123f7c8d46c976a43230f4bb166a031429eb9e918f508d6f09205ad1674f68a47de95d36286454955947c67dce40edbbb2c5f7b9173f504cb6ae114160a45563971d6a5261641acd28454729623ef2bff587003b347f191b5caeb37677024b1b66dbd0',
  clientFinish:
    '22690a306122558826d46ae42790b58a6cad7930d63f9f24b4cfe136331b89b2007b3700a4c4d68d9d6c05db0e90f2da4e2200b71235ea1b9ec88bf8d67c3d18af2724d9e82be76bf6111a0295514838edaac13fefa3ba27ad63aed2985452bfab594fc2fa50a25fb70d08',
  clientToServer: [
    {
      plaintext: 'ping',
      ciphertext: '108cdb2593e157259e21613d757c68cb6008104c',
    },
    {
      plaintext: 'second ping',
      ciphertext: '2fab5a97c24afbf67056bed6f05ac1c64885979c48dc445faa9353',
    },
  ],
  serverToClient: [
    {
      plaintext: 'pong',
      ciphertext: 'f990f906ed086f19f1583f611e7302c538581268',
    },
    {
      plaintext: 'second pong',
      ciphertext: '57fb35028dfe804c39241d8567e3f6c651b267b9347ff173a60993',
    },
  ],
} as const
