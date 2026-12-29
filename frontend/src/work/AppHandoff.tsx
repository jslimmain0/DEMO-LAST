import { useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import type { ExecutionDetail, GraphNode } from '../api/types'
import { AppIcon } from '../components/AppIcon'
import { appTransfer } from './appScheme'
import './app-scheme.css'

// QR은 이 장치에서만 생성한다. 원문을 외부 QR 서비스, 이미지 URL, 브라우저 저장소에 넣지 않는다.
export function AppHandoff({ nodes, execution }: { nodes: GraphNode[]; execution: ExecutionDetail | null }) {
  const match = appTransfer(nodes, execution)
  if (!match || !execution) return null
  const { node, uri } = match
  if (!uri) return <p role="status" className="fl-app-missing">{node.name || 'HTTP'}에서 앱 주소를 찾지 못했습니다. 앱 스킴의 응답 경로를 확인하세요.</p>
  return <AppQr key={execution.id + '/' + node.id} uri={uri}/>
}

function AppQr({ uri }: { uri: string }) {
  const [copy, setCopy] = useState('')
  const length = new TextEncoder().encode(uri).length
  const canDraw = length <= 2900
  const [large, setLarge] = useState(length > 700)
  const copyAddress = async () => {
    try { await navigator.clipboard.writeText(uri); setCopy('복사됨') }
    catch { setCopy('클립보드 권한을 확인하세요.') }
  }
  return <section className="fl-app-qr" aria-label="앱 스킴 QR" data-large={large}>
    {canDraw && <button type="button" aria-label={large ? 'QR 축소' : 'QR 확대'} aria-pressed={large}
      onClick={() => setLarge(!large)} className="fl-app-code">
      <QRCodeSVG value={uri} marginSize={4} size={360} level={length > 2250 ? 'L' : 'M'} title="휴대폰에서 스캔할 앱 주소"/>
    </button>}
    <div>
      <strong>{canDraw ? '휴대폰에서 QR 스캔' : '앱 주소가 너무 길어 QR을 만들 수 없습니다.'}</strong>
      <span><AppIcon name="phone" size={15}/>{uri.split(':',1)[0]} 앱으로 연결</span>
      <button type="button" className="wk-link" onClick={copyAddress}><AppIcon name="copy" size={14}/><span aria-live="polite">{copy || '앱 주소 복사'}</span></button>
    </div>
  </section>
}
