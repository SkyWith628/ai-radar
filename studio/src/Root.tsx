import { Composition, type CalculateMetadataFunction } from 'remotion'
import sample1 from '../fixtures/sample-props-signal1.json'
import sample from '../fixtures/sample-props.json'
import './fonts.ts'
import { type Signal3Props, videoConfigOf } from './props.ts'
import { Signal1 } from './Signal1.tsx'
import { Signal3 } from './Signal3.tsx'

const defaults = (p: unknown): Signal3Props => ({ ...(p as Signal3Props), baseUrl: null, showSafeArea: false })
const signal3 = defaults(sample)
const signal1 = defaults(sample1)

/** 길이·크기는 props 에서 온다(duration_s · fps · width · height). */
const calculateMetadata: CalculateMetadataFunction<Signal3Props> = ({ props }) => videoConfigOf(props)

/** 구성 id = RenderProps.format. */
export function Root() {
  return (
    <>
      <Composition id="signal3" component={Signal3} defaultProps={signal3} calculateMetadata={calculateMetadata} {...videoConfigOf(signal3)} />
      <Composition id="signal1" component={Signal1} defaultProps={signal1} calculateMetadata={calculateMetadata} {...videoConfigOf(signal1)} />
    </>
  )
}
