import {build} from 'esbuild'
import {mkdirSync} from 'node:fs'
mkdirSync('dist',{recursive:true})
await build({entryPoints:['plugin/src/client.jsx'],outfile:'plugin/client.js',bundle:true,format:'iife',platform:'browser',target:'chrome110',charset:'utf8',loader:{'.css':'text'},legalComments:'none'})
