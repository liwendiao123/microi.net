// 只记录官方 MCP 上传且公共 CDN 原始字节验签通过的课件；历史 PPTX 和旧别名保留兼容。
export const trainingDownloads = Object.freeze([
  {
    "legacyPath": "/downloads/microi-ai-development-framework-training-syllabus-dark.pdf",
    "url": "https://file.microi.net/itdos/official-docs/downloads/4fb3776e2efd3090fb70a0eb0ee3637c473f8fa7da15b334f3259942588c321f/202611/microi-ai-development-framework-training-syllabus-dark-01M88ZG4K9WDW6EM02DQG85TG6.pdf",
    "bytes": 22537552,
    "sha256": "4fb3776e2efd3090fb70a0eb0ee3637c473f8fa7da15b334f3259942588c321f",
    "mimeType": "application/pdf"
  },
  {
    "legacyPath": "/downloads/microi-ai-development-framework-training-syllabus-dark.pptx",
    "url": "https://file.microi.net/itdos/official-docs/downloads/99271bbea9006d78b0f0654ea88630789d7e536d0b13776e3c67445f4532c7f0/202610/microi-ai-development-framework-training-syllabus-dark.pptx",
    "bytes": 9884014,
    "sha256": "99271bbea9006d78b0f0654ea88630789d7e536d0b13776e3c67445f4532c7f0",
    "mimeType": "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  },
  {
    "legacyPath": "/downloads/microi-ai-development-framework-training-syllabus-light.pdf",
    "url": "https://file.microi.net/itdos/official-docs/downloads/c133adde4dd3e3a439c3e542423e09cb752b3f60568670fd827c77b5ede3af76/202611/microi-ai-development-framework-training-syllabus-light-01M88ZRVHKD16S92V7GW9VRE97.pdf",
    "bytes": 23443611,
    "sha256": "c133adde4dd3e3a439c3e542423e09cb752b3f60568670fd827c77b5ede3af76",
    "mimeType": "application/pdf"
  },
  {
    "legacyPath": "/downloads/microi-ai-development-framework-training-syllabus-light.pptx",
    "url": "https://file.microi.net/itdos/official-docs/downloads/f44e95319d5ee75702f57aa34ef0ad68c1332d04190160138ce10bd5a0abcf7a/202610/microi-ai-development-framework-training-syllabus-light.pptx",
    "bytes": 9822287,
    "sha256": "f44e95319d5ee75702f57aa34ef0ad68c1332d04190160138ce10bd5a0abcf7a",
    "mimeType": "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  },
  {
    "legacyPath": "/downloads/microi-ai-development-framework-training-syllabus.pdf",
    "url": "https://file.microi.net/itdos/official-docs/downloads/494b6a08a086c41dcf03cf86ee7390459d17981fbfebe45f4c4bf960b07355e5/202610/microi-ai-development-framework-training-syllabus.pdf",
    "bytes": 377239,
    "sha256": "494b6a08a086c41dcf03cf86ee7390459d17981fbfebe45f4c4bf960b07355e5",
    "mimeType": "application/pdf"
  },
  {
    "legacyPath": "/downloads/microi-enterprise-application-training-syllabus-dark.pdf",
    "url": "https://file.microi.net/itdos/official-docs/downloads/2a6a5d256753ca563373ddf36f8385317e6e9d93003dee4e832edba707a0bb18/202611/microi-enterprise-application-training-syllabus-dark-01M89085NA9KFQ0M1RGXTYVAVR.pdf",
    "bytes": 6144699,
    "sha256": "2a6a5d256753ca563373ddf36f8385317e6e9d93003dee4e832edba707a0bb18",
    "mimeType": "application/pdf"
  },
  {
    "legacyPath": "/downloads/microi-enterprise-application-training-syllabus-dark.pptx",
    "url": "https://file.microi.net/itdos/official-docs/downloads/69fa8d983f3d96c965faf4057736d3e1a8f4b40e21f99bd1c0582d104ff7808b/202610/microi-enterprise-application-training-syllabus-dark.pptx",
    "bytes": 3714058,
    "sha256": "69fa8d983f3d96c965faf4057736d3e1a8f4b40e21f99bd1c0582d104ff7808b",
    "mimeType": "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  },
  {
    "legacyPath": "/downloads/microi-enterprise-application-training-syllabus-light.pdf",
    "url": "https://file.microi.net/itdos/official-docs/downloads/3a1f4dfac7046a5fa14474a3ff44b0142ede6c5a9b4269c555fe690dbbca2e11/202611/microi-enterprise-application-training-syllabus-light-01M890ABTVHBD4AKK6DH3DVVZ5.pdf",
    "bytes": 6393801,
    "sha256": "3a1f4dfac7046a5fa14474a3ff44b0142ede6c5a9b4269c555fe690dbbca2e11",
    "mimeType": "application/pdf"
  },
  {
    "legacyPath": "/downloads/microi-enterprise-application-training-syllabus-light.pptx",
    "url": "https://file.microi.net/itdos/official-docs/downloads/ffed1f8f7a55ee1dfba95a72592778c25ea9c9afdaba44bfb3c0274199d19ccc/202610/microi-enterprise-application-training-syllabus-light.pptx",
    "bytes": 3936339,
    "sha256": "ffed1f8f7a55ee1dfba95a72592778c25ea9c9afdaba44bfb3c0274199d19ccc",
    "mimeType": "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  }
].map(asset => Object.freeze(asset)))
