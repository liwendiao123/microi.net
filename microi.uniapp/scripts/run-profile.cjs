const path = require('path')
const { spawnSync } = require('child_process')
const { activateProfile, loadProfile, projectRoot } = require('./lib/profile-manager.cjs')

const [, , profileId = 'xjy', action = 'build', platform = 'mp-weixin'] = process.argv
const profile = loadProfile(profileId)
const restore = activateProfile(profileId)
const uniBin = require.resolve('@dcloudio/vite-plugin-uni/bin/uni.js')
const args = action === 'dev' ? ['-p', platform] : ['build', '-p', platform]
const env = {
  ...process.env,
  MICROI_PROFILE: profileId
}

if (profileId !== 'xjy') {
  env.UNI_OUTPUT_DIR = path.join(projectRoot, 'dist', action, `${profileId}-${platform}`)
}

let exitCode = 1
try {
  console.log(`[profile] ${profile.label} (${profileId}) -> ${action}:${platform}`)
  const result = spawnSync(process.execPath, [uniBin, ...args], {
    cwd: projectRoot,
    env,
    stdio: 'inherit'
  })
  exitCode = typeof result.status === 'number' ? result.status : 1
  if (result.error) throw result.error

  if (exitCode === 0 && action === 'build' && platform === 'mp-weixin') {
    const finalize = spawnSync(process.execPath, [path.join(projectRoot, 'scripts', 'finalize-wechat-build.js'), profileId], {
      cwd: projectRoot,
      env,
      stdio: 'inherit'
    })
    exitCode = typeof finalize.status === 'number' ? finalize.status : 1
    if (finalize.error) throw finalize.error
    if (exitCode === 0 && profileId === 'xjy') {
      const shareCheck = spawnSync(process.execPath, [path.join(projectRoot, 'scripts', 'check-built-share-hooks.cjs')], {
        cwd: projectRoot,
        env,
        stdio: 'inherit'
      })
      exitCode = typeof shareCheck.status === 'number' ? shareCheck.status : 1
      if (shareCheck.error) throw shareCheck.error
    }
    if (exitCode === 0) {
      // 编译成功还不等于可交付：超体积、跨包引用和孤立 JS 必须阻断生产构建。
      const qualityCheck = spawnSync(process.execPath, [path.join(projectRoot, 'scripts', 'check-wechat-quality.js'), profileId], {
        cwd: projectRoot,
        env,
        stdio: 'inherit'
      })
      exitCode = typeof qualityCheck.status === 'number' ? qualityCheck.status : 1
      if (qualityCheck.error) throw qualityCheck.error
    }
  }
} finally {
  restore()
}

process.exit(exitCode)
