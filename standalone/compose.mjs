// Build one DSH client without replacing window.__ModuleLoader__ or evaluating code at runtime.
// The two factories retain their original closures. Only the DSH host context is shared.
export function compose(nativeSource, teamSource, id) {
  const capture = (source, name) => {
    const marker = 'window.__ModuleLoader__.load('
    if (source.split(marker).length !== 2) throw Error('Unexpected client entry: ' + name)
    return 'let ' + name + ';\n;(() => {\n' +
      source.replace(marker, '(entry => { ' + name + ' = entry })(') + '\n})();\n'
  }
  return `// ChiefChat with the DS Bot Native client. See LICENSE and NOTICE.
;(() => {
${capture(nativeSource, 'bots')}
${capture(teamSource, 'team')}
if (bots.id !== '@yangyuchen/ds-bot-native' || team.id !== ${JSON.stringify(id)}) throw Error('Unexpected client identity')
window.__ModuleLoader__.load({
  id: team.id,
  factory(require) {
    const personal = bots.factory(require)
    const messages = team.factory(require)
    return {
      inject: [...new Set([...personal.inject, ...messages.inject])],
      async apply(ctx) {
        await personal.apply(ctx, {dashboard:{title:'ChiefChat', label:'团队通讯', extra:messages.TeamDashboard}})
        return messages.apply(ctx)
      }
    }
  }
})
})()
`
}
