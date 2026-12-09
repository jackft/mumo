// `pnpm gen:plugin-types` — rewrite index.d.ts from the current sources.
import { writeFileSync } from 'node:fs'
import { generatePluginTypes, OUTPUT_PATH } from './generate.js'

writeFileSync(OUTPUT_PATH, generatePluginTypes())
console.log(`wrote ${OUTPUT_PATH}`)
