// Inlines the bundled preview script into prototypes/dragon-breath.html
// between the BUNDLE markers. See dragon-breath.entry.js for the full command.
import fs from 'fs'
const html = new URL('./dragon-breath.html', import.meta.url)
const js = fs.readFileSync(process.argv[2], 'utf8').replace(/<\/script/g, '<\\/script')
const src = fs.readFileSync(html, 'utf8')
const out = src.replace(/<script id="bundle">[\s\S]*?<\/script>/, () => `<script id="bundle">${js}</script>`)
fs.writeFileSync(html, out)
console.log('inlined', js.length, 'bytes')
