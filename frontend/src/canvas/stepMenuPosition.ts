import type { Anchor } from './stepTargets'

type Box = Pick<DOMRect,'left'|'right'|'top'|'bottom'>
const clamp = (n:number,min:number,max:number) => Math.max(min,Math.min(n,max))

/** Position relative to the clicked control. A horizontal wire usually has
 * room immediately below it, a vertical wire beside it. Never cross the
 * whole chain just to keep a distant card in view. */
export function stepMenuPosition(at:Anchor, size:{width:number;height:number}, screen:Box, cards:Box[], canvas?:Box) {
  const {width,height} = size
  const button = at.trigger ?? {left:at.x,right:at.x,top:at.y,bottom:at.y}
  const x = (button.left+button.right)/2, y = (button.top+button.bottom)/2
  const gap = 10
  const inCanvas = canvas && x>=canvas.left && x<=canvas.right && y>=canvas.top && y<=canvas.bottom
  // Leave the palette and inspector clear when the dialog fits on the canvas.
  const left = Math.max(screen.left,inCanvas ? canvas.left : screen.left)+8
  const right = Math.min(screen.right,inCanvas ? canvas.right : screen.right)-8
  const minX = right-left>=width ? left : screen.left+8
  const maxX = (right-left>=width ? right : screen.right-8)-width
  const minY = screen.top+8
  const maxY = screen.bottom-8
  const limit = Math.max(0,Math.min(494,maxY-minY))
  const panel = (start:number,top:number,bottom=maxY)=>{
    const y = clamp(top,minY,bottom-Math.min(height,limit))
    return {left:clamp(start,minX,maxX),top:y,maxHeight:Math.min(limit,bottom-y)}
  }
  if (!cards.length && !at.trigger) return panel(x-32,y)
  const beside = (boxes:Box[])=>{
    const after = Math.max(button.right,...boxes.map(b=>b.right))+gap
    const before = Math.min(button.left,...boxes.map(b=>b.left))-gap
    if (after<=maxX && after-button.right<=200) return panel(after,y-32)
    if (before-width>=minX && button.left-before<=200) return panel(before-width,y-32)
  }
  const stacked = (boxes:Box[])=>{
    const below = Math.max(minY,Math.max(button.bottom,...boxes.map(b=>b.bottom))+gap)
    const above = Math.min(maxY,Math.min(button.top,...boxes.map(b=>b.top))-gap)
    const need = Math.min(320,height)
    const down = below-button.bottom<=96 && maxY-below>=need
    const up = button.top-above<=96 && above-minY>=need
    const start = x-width/2
    if (down && (!up || maxY-below>=Math.min(height,above-minY))) {
      // Keep the trigger and card names visible. Only the choices scroll.
      return {left:clamp(start,minX,maxX),top:below,maxHeight:Math.min(limit,maxY-below)}
    }
    if (up) return panel(start,above-height,above)
  }
  const [source,destination] = cards
  const horizontal = destination && (source.right<=destination.left || destination.right<=source.left)
  const preferred = horizontal ? stacked(cards) ?? beside(cards) : beside(cards) ?? stacked(cards)
  if (preferred) return preferred
  // If both endpoints cannot stay visible, preserve the source first.
  return (destination && (beside([source]) ?? stacked([source]))) ||
    stacked([]) || beside([]) || panel(x-width/2,y-32)
}
