// 샘플 props 의 실물 화면(visuals)을 fixtures/visuals/*.svg 로 다시 채운다(data URL).
// 실행: node scripts/embed-fixture-visuals.ts  (studio 폴더에서)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = 'fixtures/visuals'
const visuals = readdirSync(dir)
  .filter((f) => f.endsWith('.svg'))
  .sort()
  .map((f) => `data:image/svg+xml;utf8,${encodeURIComponent(readFileSync(join(dir, f), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/\n\s*/g, '').trim())}`)

const target = 'fixtures/sample-props-signal1.json'
const props = JSON.parse(readFileSync(target, 'utf8')) as { visuals?: string[] }
props.visuals = visuals
writeFileSync(target, `${JSON.stringify(props, null, 2)}\n`)
console.log(`${target}: visuals ${visuals.length}장`)
