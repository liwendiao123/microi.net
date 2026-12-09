'use strict';

const { constants } = require('node:crypto');
const { readFileSync } = require('node:fs');
const https = require('node:https');
const { isIP } = require('node:net');
const { pipeline } = require('node:stream');
const { checkServerIdentity } = require('node:tls');
const { createBrotliDecompress, createGunzip, createInflate } = require('node:zlib');

const hopHeaders = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate',
  'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'
]);

function requestHeaders(input, body) {
  const headers = Object.create(null);
  const excluded = new Set(hopHeaders);
  excluded.add('host').add('content-length').add('expect').add('accept-encoding');

  for (const [name, values] of Object.entries(input)) {
    if (name.toLowerCase() === 'connection') {
      for (const value of values) {
        for (const token of value.split(',')) excluded.add(token.trim().toLowerCase());
      }
    }
  }
  for (const [name, values] of Object.entries(input)) {
    if (!excluded.has(name.toLowerCase())) headers[name] = values;
  }
  headers['Accept-Encoding'] = 'identity';
  if (body) headers['Content-Length'] = body.length;
  return headers;
}

function responseHeaders(response, decoded) {
  const excluded = new Set(hopHeaders);
  excluded.add('content-length');
  if (decoded) excluded.add('content-encoding');
  for (const token of (response.headers.connection ?? '').split(',')) {
    excluded.add(token.trim().toLowerCase());
  }
  const headers = [];
  for (let index = 0; index < response.rawHeaders.length; index += 2) {
    const name = response.rawHeaders[index];
    if (!excluded.has(name.toLowerCase())) headers.push([name, response.rawHeaders[index + 1]]);
  }
  return headers;
}

function decoder(response) {
  const encoding = (response.headers['content-encoding'] ?? '').trim().toLowerCase();
  switch (encoding) {
    case '':
    case 'identity': return null;
    case 'gzip':
    case 'x-gzip': return createGunzip();
    case 'deflate': return createInflate();
    case 'br': return createBrotliDecompress();
    default: throw Object.assign(new Error(), { code: 'UNSUPPORTED_CONTENT_ENCODING' });
  }
}

function send(message) {
  const endpoint = new URL(message.Url);
  if (endpoint.protocol !== 'https:' || !endpoint.href.startsWith(endpoint.origin + '/')
      || !message.Addresses?.length) {
    return Promise.reject(Object.assign(new Error(), { code: 'INVALID_ORIGIN' }));
  }

  const hostname = endpoint.hostname.replace(/^\[|\]$/g, '');
  const addresses = message.Addresses.map(address => ({ address, family: isIP(address) }));
  const body = message.Body === null ? null : Buffer.from(message.Body, 'base64');

  return new Promise((resolve, reject) => {
    const request = https.request(endpoint, {
      method: message.Method,
      headers: requestHeaders(message.Headers, body),
      agent: false,
      servername: isIP(hostname) ? '' : hostname,
      checkServerIdentity: (_name, certificate) => checkServerIdentity(hostname, certificate),
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      // 只兼容初始连接。证书、主机名与 TLS 版本规则继续生效，连接期间禁用重协商。
      secureOptions: constants.SSL_OP_LEGACY_SERVER_CONNECT | constants.SSL_OP_NO_RENEGOTIATION,
      lookup(lookupHost, options, callback) {
        const matches = addresses.filter(item => item.family && (!options.family || options.family === item.family));
        if (lookupHost !== hostname || matches.length === 0) {
          callback(Object.assign(new Error(), { code: 'INVALID_RESOLVED_ADDRESS' }));
        } else if (options.all) {
          callback(null, matches);
        } else {
          callback(null, matches[0].address, matches[0].family);
        }
      }
    }, response => {
      // 只返回这一跳的响应。业务 POST 一次发送，不根据错误结果自动重试或追随重定向。
      let transform;
      try {
        transform = message.Method === 'HEAD' || [204, 304].includes(response.statusCode)
          ? null
          : decoder(response);
      } catch (error) {
        response.destroy();
        reject(error);
        return;
      }
      const content = transform ?? response;
      const chunks = [];
      let size = 0;
      content.on('error', reject);
      content.on('data', chunk => {
        size += chunk.length;
        if (size > message.MaxBodyBytes) {
          content.destroy(Object.assign(new Error(), { code: 'RESPONSE_TOO_LARGE' }));
        } else {
          chunks.push(chunk);
        }
      });
      content.on('end', () => resolve({
        StatusCode: response.statusCode,
        Headers: responseHeaders(response, !!transform),
        Body: Buffer.concat(chunks, size).toString('base64')
      }));
      if (transform) pipeline(response, transform, error => { if (error) reject(error); });
    });
    request.on('error', reject);
    request.on('upgrade', (_response, socket) => {
      socket.destroy();
      reject(Object.assign(new Error(), { code: 'HTTP_UPGRADE_UNSUPPORTED' }));
    });
    request.end(body);
  });
}

Promise.resolve()
  .then(() => send(JSON.parse(readFileSync(0, 'utf8'))))
  .catch(error => ({ StatusCode: 0, ErrorCode: error.code ?? 'TRANSPORT_ERROR' }))
  .then(result => process.stdout.write(JSON.stringify(result)));
