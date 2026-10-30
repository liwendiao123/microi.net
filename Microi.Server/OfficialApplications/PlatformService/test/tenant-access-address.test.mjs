import assert from 'node:assert/strict'
import test from 'node:test'
import * as address from '../src/tenant-launch-url.js'

test('从浏览器注册域生成租户子域，不依赖固定官方域', () => {
  assert.equal(address.buildTenantAccessDefault('customer', 'https://admin.example.com:8443'), 'customer.example.com')
  assert.equal(address.buildTenantAccessDefault('customer', 'https://console.example.com.cn'), 'customer.example.com.cn')
  assert.equal(address.buildTenantAccessDefault('customer', 'https://console.example.co.uk'), 'customer.example.co.uk')
  assert.equal(address.buildTenantAccessDefault('', 'https://admin.example.com'), '')
  assert.equal(address.buildTenantAccessDefault('customer', ''), '')
})

test('IP 与本机地址只生成中文端口提示，不沿用主租户端口', () => {
  assert.equal(address.buildTenantAccessDefault('customer', 'http://192.168.1.10:8080'), '192.168.1.10:手动指定端口号')
  assert.equal(address.buildTenantAccessDefault('', 'http://192.168.1.10:8080'), '192.168.1.10:手动指定端口号')
  assert.equal(address.buildTenantAccessDefault('customer', 'http://[fd00::1]:8080'), '[fd00::1]:手动指定端口号')
  assert.equal(address.buildTenantAccessDefault('customer', 'http://localhost:61500'), 'localhost:手动指定端口号')
})

test('租户访问地址允许域名、IP 端口和 HTTP(S) URL', () => {
  for (const value of ['', 'customer.example.com', '192.168.1.10:8081', '192.168.1.10:8082',
    'http://192.168.1.10:8081', 'https://customer.example.com:8443/v2', '[fd00::1]:8081']) {
    assert.equal(address.validateTenantAccessAddress(value), '', value)
  }
})

test('中文提示未修改、非法端口、凭据和非 HTTP 协议不能提交', () => {
  for (const value of ['192.168.1.10:手动指定端口号', '192.168.1.10:0', '192.168.1.10:65536',
    '192.168.1.10:abc', '999.168.1.10:80', 'https://user:password@example.com',
    'javascript:alert(1)', 'ftp://example.com', 'https://example.com/?token=x', 'https://example.com/#x',
    'https://bad..example.com', 'example.com\\evil', 'example.com;other.example.com', 'https://example.com\n']) {
    assert.ok(address.validateTenantAccessAddress(value), value)
  }
})

test('访问链接保持用户协议与端口，不生成重复 https 前缀', () => {
  const result = address.buildTenantLaunchProjection({ webBase: 'http://192.168.1.10:8080',
    apiBase: 'http://192.168.1.10:61601', osClient: 'customer', domainName: 'http://192.168.1.10:8081/v2' })
  assert.equal(result.BareDomainUrl, 'http://192.168.1.10:8081/v2')
  assert.equal(address.buildTenantLaunchProjection({ webBase: 'http://192.168.1.10:8080',
    apiBase: 'http://192.168.1.10:61601', osClient: 'customer', domainName: '192.168.1.10:8081' }).BareDomainUrl,
  'http://192.168.1.10:8081')
})
