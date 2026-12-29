import { toast } from '../components/toast'
import type { Receipt } from './folderFile'

export function reportImport(receipt: Receipt) {
  const { warnings } = receipt
  toast(['폴더를 가져왔습니다.', ...warnings].join(' '), warnings.length ? 'info' : 'ok')
}
