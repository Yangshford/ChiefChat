// Mirror Native's optional code-mode activation, keeping the upstream package intact.
import {inject as services} from './native/src/host/entry.js'
import {installPreferences} from './bot-rules.js'
export {name} from './native/src/host/entry.js'
export const inject=[...services,'sessionPersistence']

export async function apply(ctx,config={}){
  const host=await import('./native/index.js')
  const defaultEnabled=config.codeMode?.enabled===true
  let plugin,installer
  try{
    ;[plugin,installer]=await Promise.all([import('./native/code-mode.js'),import('./native/src/host/bot-code-mode.js')])
  }catch(error){if(defaultEnabled)throw error}
  const rt=host.apply(ctx,config)
  installPreferences(rt)
  if(plugin&&typeof ctx.plugin==='function'){
    const {enabled,...options}=config.codeMode??{}
    const codeConfig=plugin.Config(options)
    await ctx.plugin({
      name:'ds-bot-code-mode-scopes',inject:plugin.inject,
      apply(child){installer.installBotCodeMode(rt,{ctx:child,plugin,config:codeConfig,defaultEnabled})}
    })
  }
}
