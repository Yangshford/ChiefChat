import {build} from 'esbuild'
import {readFileSync, writeFileSync} from 'node:fs'
import {compose} from './standalone/compose.mjs'

const read=path=>readFileSync(path,'utf8')
const pkg=JSON.parse(read('plugin/package.json'))
const team=await build({
  entryPoints:['plugin/src/client.jsx'], outfile:'plugin/client.js', write:false,
  bundle:true, format:'iife', platform:'browser', target:'chrome110',
  charset:'utf8', loader:{'.css':'text'}, legalComments:'none',
})
// The directory linked by DSH and the offline package use the exact same client.
const client=compose(read('plugin/native/client.js'),team.outputFiles[0].text,pkg.name)
writeFileSync('plugin/client.js',client)
