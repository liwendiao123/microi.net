import { defineConfig } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
import { mpCompactRegionData } from './scripts/lib/compact-region-data.cjs'
import { encryptlongRuntimeCompat } from './scripts/lib/encryptlong-compat.cjs'
import { hbuilderEasycomCompat } from './scripts/lib/hbuilder-easycom-compat.cjs'
import { wechatSubpackageChunks } from './scripts/lib/wechat-subpackage-chunks.cjs'

export default defineConfig(({ mode }) => ({
  // HBuilderX 的“运行到微信开发者工具”也可能用于上传，开发构建需要压缩 JS 才能预留包体余量。
  build: mode === 'development' && process.env.UNI_PLATFORM === 'mp-weixin'
    ? { minify: 'terser' }
    : undefined,
  css: {
    preprocessorOptions: {
      scss: {
        // 当前 uni-app 锁定的 Vite 5.2 使用 Sass 旧 API；仅收敛这项依赖警告，保留样式错误与其他警告。
        // 升级到支持现代 Sass API 的编译器后，应一并移除此兼容配置。
        silenceDeprecations: ['legacy-js-api']
      }
    }
  },
  plugins: [
    uni(),
    hbuilderEasycomCompat(),
    mpCompactRegionData(),
    encryptlongRuntimeCompat(),
    wechatSubpackageChunks()
  ]
}))
