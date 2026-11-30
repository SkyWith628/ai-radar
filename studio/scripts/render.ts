// 쇼츠 렌더 CLI. Node 의 타입 제거 실행으로 돈다(`node scripts/render.ts`).
//   npm --prefix studio run render -- --short <id> [--api http://localhost:5173] [--out <dir>] [--no-patch]
//   npm --prefix studio run render:sample            (fixtures/sample-props.json → ~/ai-radar-shorts/renders/sample.mp4)
//   추가: --props <file.json>  --out-file <path.mp4>  --concurrency <n>
// 결과물은 저장소 밖(~/ai-radar-shorts/renders/YYYY-MM-DD/short-<id>.mp4)에만 쓴다.
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { bundle } from '@remotion/bundler'
import { ensureBrowser, getVideoMetadata, renderMedia, selectComposition } from '@remotion/renderer'
import type { RenderProps, Signal3Props } from '../src/props.ts'

const STUDIO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = resolve(STUDIO, '..')
const RENDERS = join(homedir(), 'ai-radar-shorts', 'renders')
const FORMATS = ['signal3', 'signal1']

const { values: args } = parseArgs({
  options: {
    short: { type: 'string' },
    props: { type: 'string' },
    api: { type: 'string', default: 'http://localhost:5173' },
    out: { type: 'string' },
    'out-file': { type: 'string' },
    'no-patch': { type: 'boolean', default: false },
    concurrency: { type: 'string' },
  },
})

function fail(msg: string): never {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

const expandHome = (p: string) => (p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p)
const api = (args.api ?? 'http://localhost:5173').replace(/\/+$/, '')
const today = () => {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

async function errorText(res: Response): Promise<string> {
  const body = await res.text()
  try {
    const j = JSON.parse(body) as { detail?: unknown }
    if (j.detail !== undefined) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail)
  } catch {
    /* JSON 아님 */
  }
  return body.slice(0, 500)
}

async function loadProps(): Promise<RenderProps> {
  if (args.props) return JSON.parse(readFileSync(resolve(STUDIO, expandHome(args.props)), 'utf8')) as RenderProps
  if (!args.short) fail('--short <id> 또는 --props <file> 가 필요합니다')
  if (!/^\d+$/.test(args.short)) fail(`--short 는 숫자여야 합니다: ${args.short}`)
  const url = `${api}/api/shorts/${args.short}/props?final=true` // 검토를 통과한 대본만 렌더
  let res: Response
  try {
    res = await fetch(url)
  } catch (e) {
    fail(`${url} 에 연결하지 못했습니다 (${(e as Error).message}). --api 를 확인하세요.`)
  }
  if (!res.ok) fail(`${url} → HTTP ${res.status}: ${await errorText(res)}`)
  return (await res.json()) as RenderProps
}

function outputPath(p: RenderProps): string {
  let out: string
  if (args['out-file']) out = resolve(expandHome(args['out-file']))
  else if (args.out) out = join(resolve(expandHome(args.out)), args.props ? 'sample.mp4' : `short-${p.short_id}.mp4`)
  else if (args.props) out = join(RENDERS, 'sample.mp4')
  else out = join(RENDERS, today(), `short-${p.short_id}.mp4`)
  const rel = relative(REPO, out)
  if (!rel.startsWith('..') && !isAbsolute(rel)) fail(`저장소 안에는 쓰지 않습니다: ${out}`)
  return out
}

async function checkVoice(p: RenderProps): Promise<void> {
  if (!p.voice_url) {
    console.log('· 음성 없음: 무음 트랙으로 렌더합니다')
    return
  }
  const url = new URL(p.voice_url, `${api}/`).toString()
  const res = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-0' } }).catch((e: Error) => fail(`음성 ${url}: ${e.message}`))
  if (!res.ok) fail(`음성 ${url} → HTTP ${res.status}: ${await errorText(res)}`)
  await res.body?.cancel()
  console.log(`· 음성: ${url}`)
}

async function main() {
  const props = await loadProps()
  if (!FORMATS.includes(props.format)) fail(`지원하지 않는 형식: ${props.format}`)
  if (!props.beats?.length) fail('beats 가 비어 있습니다')
  const out = outputPath(props)
  await checkVoice(props)
  mkdirSync(dirname(out), { recursive: true })

  const inputProps: Signal3Props = { ...props, baseUrl: api, showSafeArea: false }
  const t0 = Date.now()
  await ensureBrowser()
  console.log('· 번들 중…')
  const serveUrl = await bundle({ entryPoint: join(STUDIO, 'src', 'index.ts') })
  const composition = await selectComposition({ serveUrl, id: props.format, inputProps })
  console.log(`· ${composition.width}×${composition.height} ${composition.fps}fps ${composition.durationInFrames}프레임 → ${out}`)

  let last = -1
  await renderMedia({
    serveUrl,
    composition,
    inputProps,
    codec: 'h264',
    audioCodec: 'aac',
    enforceAudioTrack: true,
    pixelFormat: 'yuv420p',
    crf: 18,
    outputLocation: out,
    concurrency: args.concurrency ? Number(args.concurrency) : null,
    onProgress: ({ progress }) => {
      const pct = Math.floor(progress * 100)
      if (pct >= last + 10) {
        last = pct - (pct % 10)
        process.stdout.write(`  ${last}%\n`)
      }
    },
  })
  const renderS = (Date.now() - t0) / 1000

  // 결과 확인: 길이(±0.5초)와 크기.
  const meta = await getVideoMetadata(out)
  const size = statSync(out).size
  const dur = meta.durationInSeconds ?? NaN
  const diff = Math.abs(dur - props.duration_s)
  console.log(
    `✓ ${out}\n  길이 ${dur.toFixed(2)}초 (props ${props.duration_s.toFixed(2)}초, 차이 ${diff.toFixed(2)}) · ` +
      `${meta.width}×${meta.height} ${meta.fps}fps ${meta.codec} · 오디오 ${meta.audioCodec ?? '없음'} · ` +
      `${(size / 1024 / 1024).toFixed(1)} MB · 렌더 ${renderS.toFixed(1)}초`,
  )
  if (!(diff <= 0.5)) fail(`길이가 props 와 0.5초 넘게 다릅니다`)

  if (args.short && !args['no-patch']) {
    const url = `${api}/api/shorts/${props.short_id}`
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ render_path: out, status: 'rendered' }),
    })
    if (!res.ok) fail(`렌더는 됐지만 서버가 상태 변경을 거절했습니다 (HTTP ${res.status}): ${await errorText(res)}`)
    console.log(`✓ PATCH ${url} → status=rendered`)
  }
}

await main()
