// 렌더·Remotion Studio 전용 글꼴 로딩. loadFont 가 delayRender 를 걸어 글꼴이 다 받아질 때까지 프레임을 찍지 않는다.
// 웹 미리보기(Player)는 이 파일을 쓰지 않는다: web/index.html 이 같은 글꼴을 이미 Google Fonts 로 불러 둔다.
import { loadFont as loadGeist } from '@remotion/google-fonts/Geist'
import { loadFont as loadGeistMono } from '@remotion/google-fonts/GeistMono'
import { loadFont as loadPlexKR } from '@remotion/google-fonts/IBMPlexSansKR'

const geist = loadGeist('normal', { weights: ['400', '500', '600'], subsets: ['latin'] })
const mono = loadGeistMono('normal', { weights: ['400', '500'], subsets: ['latin'] })
// 한글 글꼴은 유니코드 범위별 파일이 많다(가중치당 약 100개). 웹과 같게 500·600·700(훅·자막 굵게).
const kr = loadPlexKR('normal', { weights: ['500', '600', '700'], subsets: ['korean', 'latin'], ignoreTooManyRequestsWarning: true })

export const fontsReady = Promise.all([geist.waitUntilDone(), mono.waitUntilDone(), kr.waitUntilDone()])
