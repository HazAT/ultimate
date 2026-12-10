import { defineWebExtension, getState, resolveTheme } from '@/sdk/solid'

export default defineWebExtension({
  commands: [
    {
      id: 'theme.toggle',
      title: 'Toggle light and dark theme',
      group: 'Ultimate',
      run: (context) =>
        context.setTheme(resolveTheme(getState().ui.theme) === 'dark' ? 'light' : 'dark'),
    },
    {
      id: 'theme.system',
      title: 'Follow the system theme',
      group: 'Ultimate',
      when: () => getState().ui.theme !== 'system',
      run: (context) => context.setTheme('system'),
    },
  ],
})
