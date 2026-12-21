const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const layout = require('./manifest.json')

const readCode = (file) => readFileSync(join(__dirname, file), 'utf8').trimEnd()

function buildManifest() {
  const manifest = structuredClone(layout)
  const contactOptions = readCode('followup-contact-options.js')
  const targetField = manifest.tables.find(table => table.name === 'Diy_GenjinJL')
    .fields.find(field => field.name === 'KehuMC')
  targetField.v8Code = `${contactOptions}\n\n${readCode('followup-target-change.js')}`
  manifest.events = [
    { formEngineKey: 'Diy_GenjinJL', eventType: 'InFormV8', code: `${readCode('followup-in-form.js')}\n\n${contactOptions}` },
    { formEngineKey: 'Diy_GenjinJL', eventType: 'SubmitBeforeServerV8', code: readCode('../../../src/tenants/xjy/api-engines/followup-submit-before.js') },
    { formEngineKey: 'Diy_ShangjiaLXR', eventType: 'SubmitBeforeServerV8', code: readCode('merchant-contact-submit-before.js') }
  ]
  return manifest
}

if (require.main === module) process.stdout.write(`${JSON.stringify(buildManifest(), null, 2)}\n`)
module.exports = { buildManifest }
