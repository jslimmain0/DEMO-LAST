import type { TextSnapshot } from '../lib/textHistory'

// DOM의 칩 라벨 대신 토큰 원문 기준 UTF-16 위치를 저장한다. DOM을 다시 그려도 선택 방향을 유지한다.
export function tokenSnapshot(root: HTMLElement, value: string): TextSnapshot {
  const sel = window.getSelection()
  if (!sel?.anchorNode || !sel.focusNode || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) {
    return { value, anchor: value.length, head: value.length }
  }
  let position = 0
  let anchor: number | undefined, head: number | undefined
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue ?? ''
      if (node === sel.anchorNode) anchor = position + lengthOf(text.slice(0, sel.anchorOffset))
      if (node === sel.focusNode) head = position + lengthOf(text.slice(0, sel.focusOffset))
      position += lengthOf(text)
    } else if (node instanceof HTMLElement && node.dataset.token) {
      position += node.dataset.token.length
    } else {
      for (let i = 0; i <= node.childNodes.length; i++) {
        if (node === sel.anchorNode && i === sel.anchorOffset) anchor = position
        if (node === sel.focusNode && i === sel.focusOffset) head = position
        if (anchor !== undefined && head !== undefined) return
        if (i < node.childNodes.length) visit(node.childNodes[i])
      }
    }
  }
  visit(root)
  return { value, anchor: anchor ?? value.length, head: head ?? value.length }
}

function lengthOf(text: string) {
  return text.replace(/[\n\u200B]/g, '').length
}

// rebuildDom 직후에는 텍스트 노드와 칩만 있으며 칩 사이와 양 끝에는 캐럿용 패드가 있다.
export function restoreTokenSelection(root: HTMLElement, snapshot: TextSnapshot) {
  const sel = window.getSelection()
  if (!sel) return
  const point = (offset = snapshot.value.length): [Node, number] => {
    for (const node of root.childNodes) {
      if (node instanceof HTMLElement && node.dataset.token) {
        // 직접 입력한 토큰이 칩으로 바뀐 경우 내부 위치는 칩 뒤로 보낸다.
        offset = Math.max(0, offset - node.dataset.token.length)
      } else {
        const text = node.nodeValue ?? ''
        const size = lengthOf(text)
        if (offset <= size) return [node, offset + (text.startsWith('\u200B') ? 1 : 0)]
        offset -= size
      }
    }
    return [root, root.childNodes.length]
  }
  sel.setBaseAndExtent(...point(snapshot.anchor), ...point(snapshot.head))
}
