import Graph from 'graphology'
import forceAtlas2 from 'graphology-layout-forceatlas2'
import FA2Layout from 'graphology-layout-forceatlas2/worker'
import { useEffect, useRef, useState } from 'react'
import Sigma, { DEFAULT_CAMERA_STATE } from 'sigma'
import type { EdgeDisplayData, NodeDisplayData } from 'sigma/types'
import { isHot, nodeColor, nodeSize } from '../graph'
import type { GraphOut } from '../types'

interface NodeAttrs {
  x: number
  y: number
  size: number
  color: string
  label: string
  hot: boolean
}

interface EdgeAttrs {
  size: number
  color: string
  weight: number
}

type G = Graph<NodeAttrs, EdgeAttrs>

// 레이더 시안 팔레트(index.css 의 --text / --accent / --panel / --line 과 같은 값)
const FG = '#E6F0F2'
const HL = '#4FD1E0'
const PANEL = '#0A1114'
const DIMMED_NODE = '#16232A'
const DIMMED_EDGE = 'rgba(70, 100, 108, 0.08)'

const SYNC_ITERATIONS = 300 // prefers-reduced-motion: 한 번에 계산
const SETTLE_CHECK_MS = 400
const MIN_RUN_MS = 1200
const MAX_RUN_MS = 8000
const SETTLE_RATIO = 0.004 // 한 번 확인하는 동안 평균 이동이 그래프 폭의 0.4% 아래면 멈춘다

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const edgeColor = (w: number): string => `rgba(140, 176, 184, ${(0.14 + 0.56 * clamp01(w)).toFixed(3)})`
const edgeSize = (w: number): number => 0.4 + 3.2 * clamp01(w)

/** id 로 정해지는 초기 위치(같은 데이터면 같은 그림에서 출발) */
function seedPos(id: number): { x: number; y: number } {
  const a = (id * 2.399963) % (Math.PI * 2) // 황금각
  const r = 10 + ((id * 7919) % 97)
  return { x: Math.cos(a) * r, y: Math.sin(a) * r }
}

function buildGraph(data: GraphOut, prev: Map<string, { x: number; y: number }>): G {
  const g: G = new Graph<NodeAttrs, EdgeAttrs>({ type: 'undirected', multi: false, allowSelfLoops: false })
  for (const n of data.nodes) {
    const key = String(n.id)
    if (g.hasNode(key)) continue
    const p = prev.get(key) ?? seedPos(n.id)
    g.addNode(key, { x: p.x, y: p.y, size: nodeSize(n.mentions), color: nodeColor(n), label: n.name, hot: isHot(n) })
  }
  for (const e of data.edges) {
    const s = String(e.source)
    const t = String(e.target)
    if (s === t || !g.hasNode(s) || !g.hasNode(t) || g.hasEdge(s, t)) continue
    g.addEdge(s, t, { size: edgeSize(e.weight), color: edgeColor(e.weight), weight: Math.max(0.01, e.weight) })
  }
  // 새 노드는 이미 배치된 이웃 옆에서 시작해 그림이 덜 흔들리게 한다
  g.forEachNode((key, attrs) => {
    if (prev.has(key)) return
    const placed = g.neighbors(key).find((nb) => prev.has(nb))
    if (!placed) return
    const p = prev.get(placed)
    if (p) g.mergeNodeAttributes(key, { x: p.x + (attrs.x % 5), y: p.y + (attrs.y % 5) })
  })
  return g
}

function hasWebGL2(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext() // 확인용 컨텍스트는 바로 반납
    return gl !== null
  } catch {
    return false
  }
}

export type LayoutState = 'running' | 'done'

interface Props {
  data: GraphOut
  selected: number | null
  onSelect: (id: number | null) => void
  reducedMotion: boolean
}

/** sigma(WebGL) 그래프. 데이터가 바뀌면 sigma·레이아웃을 모두 버리고 새로 만든다(위치는 이어받는다). */
export function GraphCanvas({ data, selected, onSelect, reducedMotion }: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const sigmaRef = useRef<Sigma<NodeAttrs, EdgeAttrs> | null>(null)
  const positions = useRef(new Map<string, { x: number; y: number }>())
  const hovered = useRef<string | null>(null)
  const hoverNbrs = useRef(new Set<string>())
  const selectedRef = useRef<string | null>(selected === null ? null : String(selected))
  const onSelectRef = useRef(onSelect)
  const [layout, setLayout] = useState<LayoutState>('done')
  const [webgl] = useState(hasWebGL2)

  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  useEffect(() => {
    const box = boxRef.current
    if (!box || !webgl) return
    const g = buildGraph(data, positions.current)
    const settings = { ...forceAtlas2.inferSettings(g), barnesHutOptimize: g.order > 300, slowDown: 4 }

    let sigma: Sigma<NodeAttrs, EdgeAttrs>
    try {
      if (reducedMotion && g.order > 1) forceAtlas2.assign(g, { iterations: SYNC_ITERATIONS, settings, getEdgeWeight: 'weight' })
      sigma = new Sigma<NodeAttrs, EdgeAttrs>(g, box, {
        settings: {
          renderEdgeLabels: false,
          itemSizesReference: 'screen', // 크기는 화면 px (확대해도 노드가 같이 커지지 않게)
          autoRescaleContent: 'positions',
          enableNodeDrag: false,
          labelDensity: 0.6,
          labelGridCellSize: 90,
          labelRenderedSizeThreshold: 9,
          minCameraRatio: 0.08,
          maxCameraRatio: 6,
          stagePadding: 24,
          zoomDuration: reducedMotion ? 0 : 250,
          inertiaDuration: reducedMotion ? 0 : 200,
          doubleClickZoomingDuration: reducedMotion ? 0 : 200,
        },
        nodeReducer: (key, _data, attrs) => {
          const out: Partial<NodeDisplayData> = { labelColor: FG, backdropVisibility: 'hidden' }
          if (attrs.hot) {
            Object.assign(out, {
              backdropVisibility: 'visible',
              backdropArea: 'node',
              backdropColor: 'rgba(0, 0, 0, 0)',
              backdropShadowBlur: 0,
              backdropShadowColor: 'rgba(0, 0, 0, 0)',
              backdropBorderColor: HL,
              backdropBorderWidth: 1.5,
              backdropPadding: 2.5,
            } satisfies Partial<NodeDisplayData>)
          }
          const h = hovered.current
          const sel = selectedRef.current
          if (h !== null && key !== h && !hoverNbrs.current.has(key) && key !== sel) {
            return { ...out, color: DIMMED_NODE, labelVisibility: 'hidden', backdropVisibility: 'hidden', zIndex: 0 }
          }
          if (key === sel || key === h) {
            Object.assign(out, {
              labelVisibility: 'visible',
              zIndex: 3,
              backdropVisibility: 'visible',
              backdropArea: 'both',
              backdropColor: PANEL,
              backdropShadowColor: 'rgba(0, 0, 0, 0.6)',
              backdropShadowBlur: 8,
              backdropBorderColor: key === sel ? '#ffffff' : HL,
              backdropBorderWidth: key === sel ? 2 : 1,
              backdropPadding: 4,
            } satisfies Partial<NodeDisplayData>)
          } else if (h !== null) {
            Object.assign(out, { labelVisibility: 'visible', zIndex: 2 } satisfies Partial<NodeDisplayData>)
          }
          return out
        },
        edgeReducer: (key, _data, _attrs, _state, _gs, graph) => {
          const h = hovered.current
          const sel = selectedRef.current
          const [s, t] = graph.extremities(key)
          if (h !== null) {
            return s === h || t === h ? { zIndex: 2 } : { color: DIMMED_EDGE, zIndex: 0 }
          }
          if (sel !== null && (s === sel || t === sel)) return { zIndex: 1 } satisfies Partial<EdgeDisplayData>
          return {}
        },
      })
    } catch (e) {
      console.error('sigma 초기화 실패', e)
      g.clear()
      return
    }
    sigmaRef.current = sigma

    const refresh = () => sigma.refresh({ skipIndexation: true })
    sigma.on('enterNode', ({ node }) => {
      hovered.current = node
      hoverNbrs.current = new Set(g.neighbors(node))
      refresh()
    })
    sigma.on('leaveNode', () => {
      hovered.current = null
      hoverNbrs.current = new Set()
      refresh()
    })
    sigma.on('clickNode', ({ node }) => onSelectRef.current(Number(node)))
    sigma.on('clickStage', () => onSelectRef.current(null))

    // ForceAtlas2: 웹 워커에서 돌리고, 움직임이 잦아들면(또는 최대 시간) 멈춘다
    let fa2: FA2Layout<NodeAttrs, EdgeAttrs> | null = null
    let timer: number | null = null
    if (!reducedMotion && g.order > 1) {
      fa2 = new FA2Layout<NodeAttrs, EdgeAttrs>(g, { settings, getEdgeWeight: 'weight' })
      fa2.start()
      setLayout('running')
      const started = performance.now()
      let last = new Map<string, [number, number]>()
      g.forEachNode((k, a) => last.set(k, [a.x, a.y]))
      timer = window.setInterval(() => {
        let moved = 0
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
        const next = new Map<string, [number, number]>()
        g.forEachNode((k, a) => {
          const p = last.get(k)
          if (p) moved += Math.hypot(a.x - p[0], a.y - p[1])
          next.set(k, [a.x, a.y])
          minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x)
          minY = Math.min(minY, a.y); maxY = Math.max(maxY, a.y)
        })
        last = next
        const extent = Math.max(1, maxX - minX, maxY - minY)
        const elapsed = performance.now() - started
        const settled = elapsed > MIN_RUN_MS && moved / Math.max(1, g.order) < extent * SETTLE_RATIO
        if (settled || elapsed > MAX_RUN_MS) {
          fa2?.stop()
          if (timer !== null) window.clearInterval(timer)
          timer = null
          setLayout('done')
        }
      }, SETTLE_CHECK_MS)
    } else {
      setLayout('done')
    }

    return () => {
      if (timer !== null) window.clearInterval(timer)
      fa2?.kill()
      const keep = new Map<string, { x: number; y: number }>()
      g.forEachNode((k, a) => keep.set(k, { x: a.x, y: a.y }))
      positions.current = keep
      hovered.current = null
      hoverNbrs.current = new Set()
      sigma.removeAllListeners()
      sigma.kill()
      sigmaRef.current = null
      g.clear()
    }
  }, [data, reducedMotion, webgl])

  // 선택이 바뀌거나 배치가 끝나면 강조를 다시 그리고 그 노드로 카메라를 옮긴다(배치 중에는 노드가 움직이므로 끝난 뒤 한 번 더)
  useEffect(() => {
    const key = selected === null ? null : String(selected)
    selectedRef.current = key
    const sigma = sigmaRef.current
    if (!sigma) return
    sigma.refresh({ skipIndexation: true })
    if (key === null) return
    const graph = sigma.getGraph()
    if (!graph.hasNode(key)) return
    const a = graph.getNodeAttributes(key)
    const p = sigma.graphToFramedGraph({ x: a.x, y: a.y }) // 카메라는 정규화된(framed) 좌표를 쓴다
    const cam = sigma.getCamera()
    const target = { x: p.x, y: p.y, ratio: Math.min(cam.getState().ratio, 0.6) }
    if (reducedMotion) cam.setState(target)
    else void cam.animate(target, { duration: 450 })
  }, [selected, data, reducedMotion, layout])

  const zoom = (f: number) => {
    const cam = sigmaRef.current?.getCamera()
    if (!cam) return
    const ratio = cam.getState().ratio * f
    if (reducedMotion) cam.setState({ ratio })
    else void cam.animate({ ratio }, { duration: 200 })
  }
  const fit = () => {
    const cam = sigmaRef.current?.getCamera()
    if (!cam) return
    const home = DEFAULT_CAMERA_STATE
    if (reducedMotion) cam.setState(home)
    else void cam.animate(home, { duration: 300 })
  }

  return (
    <div className="gcanvas-wrap">
      <div className="gcanvas" ref={boxRef} role="img" aria-label={`엔티티 그래프: 노드 ${data.nodes.length}개, 연결 ${data.edges.length}개`} />
      <div className="gtools">
        <span className={`lbl ${layout === 'running' ? 'run' : ''}`}>{layout === 'running' ? '배치 중…' : '배치 완료'}</span>
        <button type="button" className="mini" onClick={() => zoom(1 / 1.5)} aria-label="확대">＋</button>
        <button type="button" className="mini" onClick={() => zoom(1.5)} aria-label="축소">－</button>
        <button type="button" className="mini" onClick={fit}>전체 보기</button>
      </div>
      {!webgl && <div className="empty gl-err">이 브라우저는 WebGL2를 지원하지 않아 그래프를 그릴 수 없다. 좁은 화면 목록 보기를 쓰거나 다른 브라우저로 열어라.</div>}
    </div>
  )
}
