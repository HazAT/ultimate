import { defineWebExtension, provide } from '@/sdk/solid'
import { FastMode } from '../models/ui.solid.tsx'
import { FastToggle } from './toggle.solid.tsx'

export default defineWebExtension({
  provides: [provide(FastMode, FastToggle)],
})
