/** Draw the direction tip behind the circular body; keep labels and icons upright. */
export function drawDirectionPointer(ctx: CanvasRenderingContext2D, angle: number) {
  ctx.save()
  ctx.rotate(Number.isFinite(angle) ? angle : 0)
  ctx.beginPath()
  ctx.moveTo(7, -8)
  ctx.lineTo(19, 0)
  ctx.lineTo(7, 8)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}
