import { trainingDownloads } from './training-downloads.js'

function downloadPath(filename) {
  const asset = trainingDownloads.find(row => row.legacyPath === `/downloads/${filename}`)
  if (!asset) throw new Error(`培训下载清单缺少文件：${filename}`)
  return asset.url
}

// 下载链接只引用已验签的官方 CDN；课件锚点继续保持原有版本和页码语义。
export const trainingPdfPaths = {
  technical: {
    dark: downloadPath('microi-ai-development-framework-training-syllabus-dark.pdf'),
    light: downloadPath('microi-ai-development-framework-training-syllabus-light.pdf'),
  },
  enterprise: {
    dark: downloadPath('microi-enterprise-application-training-syllabus-dark.pdf'),
    light: downloadPath('microi-enterprise-application-training-syllabus-light.pdf'),
  },
}

const trainingPptxPaths = {
  technical: {
    dark: downloadPath('microi-ai-development-framework-training-syllabus-dark.pptx'),
    light: downloadPath('microi-ai-development-framework-training-syllabus-light.pptx'),
  },
  enterprise: {
    dark: downloadPath('microi-enterprise-application-training-syllabus-dark.pptx'),
    light: downloadPath('microi-enterprise-application-training-syllabus-light.pptx'),
  },
}

// PDF/PPTX 上传后各有独立内容指纹目录，不能从 PDF 后缀推导；未知版本仍回退到技术版。
export function trainingPptxPath(version, isDark) {
  const edition = version === 'enterprise' ? 'enterprise' : 'technical'
  return trainingPptxPaths[edition][isDark ? 'dark' : 'light']
}

// 分享锚点保留原来对应的案例，和演示顺序独立。企业版旧 OA/ERP 锚点指向合并页。
const enterpriseAnchorNumbers = [1, 2, 3, 4, 5, 6, 11, 12, 9, 10]
const enterpriseAnchorAliases = {7: 5, 8: 11}
const technicalFinalAnchorNumbers = [48, 49, 45, 46, 47]

export function trainingHash(version, index) {
  const slideNumber = version === 'enterprise'
    ? enterpriseAnchorNumbers[index]
    : technicalFinalAnchorNumbers[index - 44] ?? index + 1
  return `#${version === 'enterprise' ? 'enterprise-' : ''}slide-${String(slideNumber).padStart(2, '0')}`
}

export function parseTrainingHash(hash, counts) {
  const match = /^#(enterprise-)?slide-(\d{2})$/u.exec(hash)
  if (!match) return null
  const version = match[1] ? 'enterprise' : 'technical'
  const slideNumber = Number(match[2])
  const index = version === 'enterprise'
    ? enterpriseAnchorNumbers.indexOf(enterpriseAnchorAliases[slideNumber] ?? slideNumber)
    : slideNumber >= 45 ? 44 + technicalFinalAnchorNumbers.indexOf(slideNumber) : slideNumber - 1
  if (version === 'technical' && slideNumber >= 45 && !technicalFinalAnchorNumbers.includes(slideNumber)) return null
  return index >= 0 && index < counts[version] ? { version, index } : null
}
