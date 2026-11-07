import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {lstat,readFile,readdir,mkdir,writeFile,unlink} from 'node:fs/promises'
import {join,resolve,relative,parse,isAbsolute,dirname} from 'node:path'

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const aliases=['vp-icons.css','assets/fancybox.umd.js','assets/fancybox.css']
const bareReference=/(?<![A-Za-z0-9_.-])(?:vp-icons\.css|fancybox\.umd\.js|fancybox\.css)(?![A-Za-z0-9_.-])/

// VitePress 1.6 generates social-icon CSS after rendering, immediately before
// buildEnd. Its only reference is a hard-coded link in un-hashed HTML. Never
// mutate already fingerprinted JS/CSS/JSON to compensate for an upstream change.
export async function fingerprintFinalStaticAssets(siteConfig) {
  const outDir=resolve(siteConfig.outDir)
  assert.notEqual(outDir,parse(outDir).root,'Build output cannot be a filesystem root')
  for(let current=outDir;;current=dirname(current)){
    const stat=await lstat(current);assert(!stat.isSymbolicLink(),'Build output ancestor is a link')
    if(current===dirname(current))break
  }
  const files=[]
  async function walk(folder='') {
    for(const entry of await readdir(join(outDir,folder),{withFileTypes:true})) {
      assert(!entry.isSymbolicLink(),'Build output contains a link')
      const file=join(folder,entry.name)
      if(entry.isDirectory())await walk(file)
      else {assert(entry.isFile(),'Build output contains a special entry');files.push(file)}
    }
  }
  await walk()
  const icons=await readFile(join(outDir,'vp-icons.css'))
  assert(icons.length>0&&icons.length<=1024**2,'Final VitePress icon CSS is missing or unexpectedly large')
  const sha256=digest(icons),url=`/assets/vp-icons.${sha256}.css`,htmlWrites=[]
  for(const file of files) {
    if(!/\.(?:html|m?js|css|json)$/i.test(file))continue
    const before=await readFile(join(outDir,file),'utf8')
    const after=/\.html$/i.test(file)?before.replaceAll('href="/vp-icons.css"',`href="${url}"`):before
    assert(!bareReference.test(after),`Unversioned static asset reference remains in ${file}`)
    if(after!==before){const stat=await lstat(join(outDir,file));assert.equal(stat.nlink,1,'HTML output is hard linked');htmlWrites.push({file,after})}
  }
  assert(htmlWrites.length>0,'Upstream VitePress icon HTML contract changed')
  const retired=[]
  for(const file of aliases) {
    const target=resolve(outDir,file),part=relative(outDir,target)
    assert(part&&!part.startsWith('..')&&!isAbsolute(part),'Alias escapes build output')
    try {const stat=await lstat(target);assert(stat.isFile()&&!stat.isSymbolicLink(),'Alias is not a regular build file');const bytes=await readFile(target);retired.push({path:file,bytes:bytes.length,sha256:digest(bytes)})}
    catch(error){if(error.code!=='ENOENT')throw error}
  }
  // All references were validated before changing any artifact.
  await mkdir(join(outDir,'assets'),{recursive:true})
  await writeFile(join(outDir,url.slice(1)),icons,{flag:'wx'})
  for(const {file,after}of htmlWrites)await writeFile(join(outDir,file),after)
  for(const file of retired)await unlink(join(outDir,file.path))
  return {url,bytes:icons.length,sha256,htmlFilesRewritten:htmlWrites.length,
    hashedJsCssJsonRewritten:false,retired,originalPublicInputsRemoved:false}
}
