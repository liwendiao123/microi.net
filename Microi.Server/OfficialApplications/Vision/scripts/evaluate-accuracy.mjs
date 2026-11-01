import fs from 'node:fs'
import {evaluateAccuracy} from '../src/accuracy-gate.js'
// 输入只包含标签、输出和素材摘要；客户录像/人脸原图不能随报告发布到源码仓。
if(process.argv.length<3){console.error('用法: node scripts/evaluate-accuracy.mjs <独立标注JSON> [报告JSON]');process.exit(2)}
const report=evaluateAccuracy(JSON.parse(fs.readFileSync(process.argv[2],'utf8')))
if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(report,null,2))
console.log(JSON.stringify(report,null,2));process.exitCode=report.passed?0:1
