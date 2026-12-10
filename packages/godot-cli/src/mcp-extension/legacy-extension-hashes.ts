/**
 * Frozen SHA-256 hashes of the normalised shipped copies that predate checksum trailers. Every copy
 * installed since carries its own trailer, so this list never grows.
 */
export const legacyExtensionHashes: ReadonlySet<string> = new Set([
  // 731aa05
  '9105bc236b7b00e1e15b1fd02cc627927d1cd8f043acc162a4b1b39ced222b0a',
  // 736352b
  'b2d1ceb67ef977d34a4676f2e2c041cab0d0081cb706686ede4b4fc4b4edf989',
  // 9448417
  '463987c48195e43ecc09a9c2245caed58edf67bbbbb5634281e5247954ada309',
  // 6e5c1b4
  '3f8c5c82014fc4df668a7dca458b67c025557fb0dc53cb43872592a85b76e843',
  // 1e1936d
  '9b790e2c9ccd47e0fe24f21b6c6360e2f17283856e1a3446a9feea90f77f83d6',
  // dafaf6d
  'd67ff48b92a5d956edab8003176a80d24822b8f9ce0926e360f868addd08ecd2',
  // 909e09c
  '24c2903caf605106dcf457d9aa638d3d285917f94248c40dd67dd9b2d3b263d2',
  // 51d77f0
  '9d3afd45532cbbeb441396b793f25e96a37b0295a4b3fe41f26b737e3d48a836',
  // f9f85ce, the last copy installed without a trailer
  '851b535389a973212545e712518b6a71e1182b57d74761c458f92529cd8920bc',
])
