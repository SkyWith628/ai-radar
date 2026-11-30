import { Composition, type CalculateMetadataFunction } from 'remotion'
import sample from '../fixtures/sample-props.json'
import './fonts.ts'
import { COMPOSITION_ID, type Signal3Props, videoConfigOf } from './props.ts'
import { Signal3 } from './Signal3.tsx'

const defaultProps: Signal3Props = { ...(sample as Signal3Props), baseUrl: null, showSafeArea: false }

/** 길이·크기는 props 에서 온다(duration_s · fps · width · height). */
const calculateMetadata: CalculateMetadataFunction<Signal3Props> = ({ props }) => videoConfigOf(props)

export function Root() {
  return (
    <Composition
      id={COMPOSITION_ID}
      component={Signal3}
      defaultProps={defaultProps}
      calculateMetadata={calculateMetadata}
      {...videoConfigOf(defaultProps)}
    />
  )
}
