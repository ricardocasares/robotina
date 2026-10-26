/**
 * XEdDSA interoperability vectors, all hex.
 *
 * Generated once with a throwaway Bun script (kept out of the repo) that calls
 * the `curve25519-js` dev dependency (v0.0.4), the library Baileys uses for
 * WhatsApp signatures:
 *
 *   publicKey = curve25519.generateKeyPair(privateKey).public
 *   signature = curve25519.sign(privateKey, message, random)
 *
 * `privateKey` is deliberately a mix of raw 32-byte seeds and already clamped
 * keys: both must produce the same signatures because signing clamps first.
 * `random` is the 64-byte `Z` nonce material passed to `sign`, so a stub
 * `Crypto` layer that returns it makes our signing byte-for-byte reproducible.
 * `signBit` is the top bit of `signature[63]` (the sign of the Edwards
 * public key); both values are covered. The `agreementVectors` come from
 * `curve25519.sharedKey(privateKey, publicKey)`.
 */
export interface SignatureVector {
  readonly privateKey: string
  readonly publicKey: string
  readonly message: string
  readonly random: string
  readonly signature: string
  readonly signBit: 0 | 1
}

export interface AgreementVector {
  readonly privateKey: string
  readonly publicKey: string
  readonly shared: string
}

export const signatureVectors: ReadonlyArray<SignatureVector> = [
  {
    privateKey:
      '18d6f0346a55fe0e9d56f64b065a9f955c43cc1303009e5763778ab3f9b441a9',
    publicKey:
      '710790ed77643f0d1a59dd775cbd118b08898b2ce178ffbd9d6eb7b1e370c450',
    message: '',
    random:
      'f0025884ff5ea9c5bdaf9070b6e61b24c12d5053e78d58776d9484191e465fe4d1559b86b220523e557e0097391201b611bf16b5fd261f68a38c0429b2b4a135',
    signature:
      '660249e700c5e94f631163ba486fe34bec236e4807fd0946c7febf65dcd3707968b918074ea44e97e645795468c46398482a8f6c86200e6098b18f465ae8b48f',
    signBit: 1,
  },
  {
    privateKey:
      'd0bbfbd7cc43f46c7f8b2f4c19b08c28d3f842ac764a33d7616a3661323ce54a',
    publicKey:
      '29f777552e9ec1d535f9c9433dc027c130e783c1b2a98e6ef0ce8bf128f28165',
    message: 'f5',
    random:
      '7e7a36b8a1df0adad79b1c876ff28205b8a2349b3480f87c754464c5fea573d326cd49fdc3efea4ad69521a368d74c9513a664c576a4c63ddd8d6b4f05d6e13f',
    signature:
      '1c212f545854de7d3d2abe212f72353d95716abd5efc1c9f9df6ef370d272460ffa89692dab26d56842500df877a5c43eadd7f42d695459774f794becfdf8c82',
    signBit: 1,
  },
  {
    privateKey:
      '1f27e27b318ed131c39d7d5d1bb44b90f3c4e32e2958cfd36b2fe38cf14dffbe',
    publicKey:
      '37d6e1b7bdd7939f3bd0d0e8a8e68fbbd97487f5c6e35be9fa1d23d6617e7314',
    message: '4b6e56cf59e4721cd688a180b713900f856dd594f09bad9c098de33d1dcce456',
    random:
      '6a5388fefbd9fe43b4cddf009fb097c8ffb1ed85e1f4ea3c9eeb9d01a5e4cea2e8099181db3476a2ce77c8bb39f0aa13c32a0d53fc082190fc0c78bc3a1a186c',
    signature:
      '41d55d1519834e1f9af7db67c051842b556364fb405da1b839b5c728bae6c532dd1178496a95b2e8ed20d6c602050cbfc7a743714b219c1f5d73ef5ce659f90f',
    signBit: 0,
  },
  {
    privateKey:
      'd890f3123f3c11ec5304b8b5f9d53ce8bd7e97ca3c9e5d42a96ce3d96b910f60',
    publicKey:
      '3f2ce955a0674af047ff7c0d9ec793f66d20c092713bd66b6a48bbc24b49f947',
    message:
      '5daad100e0c3ca078f042a998136a8cb46f2f23ccff2c31aeeae11b1f314b5b9eb',
    random:
      '6220dc16af41f08312cef9ea3a460d956e16564ffa0e480c55fcf77f8474c1738bfd7f27b278c168d66f2f7d8233b613836336fdb9b6a503af22689c67834f93',
    signature:
      'a4f93a9e5e2e7fb129ad55b43df26435062d23fcfb37e370be73835dd4f8babf6ec949632f84fa99e913f73eb2bce71d8a555ad1246f3391f3c4ccee5da8498a',
    signBit: 1,
  },
  {
    privateKey:
      '811a3a4cc6243294c9d895800625dcb612658f45a2211c76f13ecf5781e386fe',
    publicKey:
      '6c81eec9f7f62b51b82115eaff819126d65520e854a319d47a796f751eb90377',
    message:
      '7bbe8467401ad91b790205cc02e6e99b0e2084a9d6ffb88aaa43dc8488766293eb400c433b1b361e861c80f9fc680a98f0affb2c0a8570b1b93f8ac2e8dcfa75ba14f376480183261fdb71a87c9b0b5b6bccc511f3c75828062a19384bc82578e3d8023f',
    random:
      '7113b5ce4d8966fa9f892b24d81b93c322bb8e933cedfd71bf82cf2a4f4f407ac56c4e5b87334d0256dfc290383d74e4a16f855b276ab7a72bc333e0bc217431',
    signature:
      'bd84b71200d78fcd2b33b05e5374f77d7f916782ff7608aa9fabf6fe849fcb398b65be90d18465a08d9ffdf1787fa196cc1886f43be7a1b5c532594864fdae0e',
    signBit: 0,
  },
  {
    privateKey:
      'a83e0319b8485302dba8cc3de4681857f3f57895e5d1df8c6c75f50c1e4edb79',
    publicKey:
      '8ce524e08cf844288d0fc59525afd08c3eac39d634cd1eae9174306a07697e74',
    message:
      '801002006e942703ed51b4ff54ebe278400296bc6dbdd6565e94a5e6ea3430909cb32a7fc7762de29698e7d6de93b4a59e1b75e290e0b26b07d9e2abb23766555251773edd76098b2d390b950e4a4baa9ad36a3de7237571f34917e7fcbcfc37ec5b2f7a9fddb1074be11bc09a6087adcf4cd1c3db8ebee9c25cf5b9799c6360ca79f9d8b4e8a04a8ec8928e095f0d4b44c3bf5da9d362566edb6ac36239f0de091415b7761c6d9468832efbe9c1c79a4aa34f721b5b701c77a9091277aceeb445037b910876c3726030f809bd2a0f93f9ee24929179017bb73b2db88a44c1ceb851f2c74eab7d854d048c015bbcfac06482f692391b7e8d31d885c78e74685408',
    random:
      '8f89c698d573a449811c5784f93d515a5f8b37b200acc63ac7bb66bd7fd26845eb0c030fd32a64254260f70631e5111f24ac8feeff15112ca1c0a8257cca0263',
    signature:
      '0e51300eabb8e24d1a10f938ee3d4e7a0c30fcca098544f951738fe5d75d3e46629bb6735e10c0806e6a58dd825962790594188f5088b868af4270e2b120b285',
    signBit: 1,
  },
  {
    privateKey:
      'b4c4eef89e3e7fc1e9e5e6e3144ebaf43f6b41fecca0364e12f05ec7606994b8',
    publicKey:
      'ac0aa1c4435b86656f7e5a348c81fd1bef50884118d2d0a7f01250b928a0d931',
    message: '',
    random:
      'a67883f1d8241043b2b6c5d4d6deb901b7ee78a36ea22c0f20315f7917f8cf618cfa135f0c63774d156157af82a5ff77dbe62f6d4789cdb763598fe6eaadee48',
    signature:
      '15de1de9146204021d7e41c18817ecfe0c8cfdf3eefd23999ca193745aa82a440f7a37337350e8e644337eb099c8bb4c2164d2af7b3ea5d0abe95d4825b8100d',
    signBit: 0,
  },
  {
    privateKey:
      'f8789b265b62a777a2c1652096d6cfe30d3a73c1eaa7217fcd4fbc859e6f4a7d',
    publicKey:
      '63333bf307a698c167a1f2a469f702b2404e27b51be412dbe58fa2681a7dd55b',
    message: 'c9',
    random:
      '930cb23f7e5b121068bce6f98554308871ebea86802c3727e84a310571801b7c30489f3ae26777994cd547496f22393cbf0173b2df37d3efed1bd269976c86c6',
    signature:
      '20a78173c91e5b3b6ea03a9ec9ec1d185913ebbfbc27a0426b8ef10bd4fa1ca10b7871e9bac6e24cc70c67b7d9a894a019b265b91040e3a6af4b97b9409edc82',
    signBit: 1,
  },
  {
    privateKey:
      '789979a2b68c5286dc1d855531ff197a51042d5646101b32f39775698627a667',
    publicKey:
      '7623839b1667f758f1e5fcba858b3bdb36be0b686fbbef6a80fc5e15b5ccfb08',
    message:
      '2d392ac7e8ecc50f0434cd1a04cbfc78b1e12131debf3bc14a31c21c7d9caa90d0',
    random:
      'd8b85baefae1dc9115bcafe75cc18504dbcaa6be65193367cdafffe5b20707f6f65f7d74dba218e58e8cc9c08cdaf60fe7a9afb6eb2d5e77be4491dcdcb7fb1b',
    signature:
      '7b631dcd6afc79f5befdcbae56c146364732614b2a5963ca3a268b6c51be7438838782be109e5247d6e341704fbf258c4273f832054042cb29808befb4948902',
    signBit: 0,
  },
  {
    privateKey:
      'd4c679856893c76c1ef530e8cf1c2eec967ce504780f588b11a6c006116d4ac7',
    publicKey:
      '11765d519adb6fb6bdf0d1485a052af20905d405d8e06e4680b0cb3d83cba33c',
    message: '',
    random:
      '9473aadd181a6eb3d5d937b964eabbbce87fc27add9566ccb97dd221e3acb3b99996dbcf068e83d13d663b4e7d888b8f9ddf07c94b22d38fefbbf3e178c2a8bd',
    signature:
      'ba83ba7332687b5395c3ce0e634daf5480c919a1f940a9f4bef09478bb4d6baf147803603a169b82b5d1e56e610f13717926c3dd399620471f9353e2b605c20f',
    signBit: 0,
  },
]

export const agreementVectors: ReadonlyArray<AgreementVector> = [
  {
    privateKey:
      '787b11eccc755ca170fa1c3c7a8fb84e448b9014e678a3e034f6e3fea1e5c676',
    publicKey:
      '8d3b317d081c466bf0df9c1119f7a8b2662011041b94518bd9dcef9c4b1fc66c',
    shared: 'dc4c41aee4248106a60589864bcb698e739ec1d46f0675abe79cbf39ffee254b',
  },
  {
    privateKey:
      '00f2f7446982eb0d10445050ce41bd44293fa6ceb23e8bcf17ad6c8572da266b',
    publicKey:
      '136e266e5d71787f212156389a0902b878bfada1910a672e148430daed3a496b',
    shared: '15265b82dd3c618858ccc809eccfb0d0cbefea5456711bd281dd01f367401705',
  },
  {
    privateKey:
      '385b41236009a5a8e4be1c994760129116edfcfc738f840187de1c6fa2c7e659',
    publicKey:
      'b67cff6b7ac6a52d6d08383bd7fd5c21808caa9a32b5e2ecd5f210fde881e353',
    shared: '0125760a0a9de0410a6f3875e7980bd2f12d81043081985e6788bd268fa90c6e',
  },
]
