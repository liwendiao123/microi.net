// 只记录官方 MCP 上传且公共 CDN 原始字节验签通过的课件；历史 PPTX 和旧别名保留兼容。
export const trainingDownloads = Object.freeze([
  {
    "legacyPath": "/downloads/microi-ai-development-framework-training-syllabus-dark.pdf",
    "url": "https://file.microi.net/itdos/official-docs/downloads/b09c6bd53c7b84f693e8e2d935858c1e49cbcf151c16edc0b7231b5c9188a5b2/202611/microi-ai-development-framework-training-syllabus-dark-01M8938JEQSH1DWFRYWAD8FGB8.pdf",
    "bytes": 23114208,
    "sha256": "b09c6bd53c7b84f693e8e2d935858c1e49cbcf151c16edc0b7231b5c9188a5b2",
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
    "url": "https://file.microi.net/itdos/official-docs/downloads/efb416d99f68a5e5df69d4b38937a7e06c988fe1c1f37061c8eae27aaa4a4b4f/202611/microi-ai-development-framework-training-syllabus-light-01M8938K0FKWE3D19D9Q2VWX6G.pdf",
    "bytes": 24047848,
    "sha256": "efb416d99f68a5e5df69d4b38937a7e06c988fe1c1f37061c8eae27aaa4a4b4f",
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
    "url": "https://file.microi.net/itdos/official-docs/downloads/eaf16c5b62b66b88c2cd6c6d03b912c240429ff75d6a3a8473a3adfece9f15ee/202611/microi-enterprise-application-training-syllabus-dark-01M89389RR8AT0GC0EYXN2YY7Y.pdf",
    "bytes": 6161192,
    "sha256": "eaf16c5b62b66b88c2cd6c6d03b912c240429ff75d6a3a8473a3adfece9f15ee",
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
    "url": "https://file.microi.net/itdos/official-docs/downloads/049b93a75f577f3bc62d756ad8fbd443bb30dbc806599ea3703ace58d12af582/202611/microi-enterprise-application-training-syllabus-light-01M8938RYZZ9MF08GQGY55RN6S.pdf",
    "bytes": 6411474,
    "sha256": "049b93a75f577f3bc62d756ad8fbd443bb30dbc806599ea3703ace58d12af582",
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
