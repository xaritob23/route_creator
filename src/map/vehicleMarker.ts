/** A single outline joins the round body and direction tip without a seam. */
export function drawDirectionPointer(ctx: CanvasRenderingContext2D, angle: number) {
  const edge = 12 / Math.SQRT2
  ctx.save()
  ctx.rotate(Number.isFinite(angle) ? angle : 0)
  ctx.beginPath()
  ctx.moveTo(edge, -edge)
  ctx.lineTo(19, 0)
  ctx.lineTo(edge, edge)
  ctx.arc(0, 0, 12, Math.PI / 4, 7 * Math.PI / 4)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}
