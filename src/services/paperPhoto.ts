// Normalize photographed paper against a sliding local background. Use the
// red channel to suppress red corrections while retaining neutral ink.
export function preparePaper(canvas: HTMLCanvasElement) {
  const w = canvas.width, h = canvas.height
  if (Math.min(w,h)<240) return
  const ctx = canvas.getContext('2d')!
  const image = ctx.getImageData(0,0,w,h)
  const pixels = image.data
  const pitch = w+1
  const sum = new Uint32Array(pitch*(h+1))
  for (let y=0, i=0;y<h;y++) {
    let row = 0
    for (let x=0;x<w;x++,i+=4) {
      row += pixels[i]
      sum[(y+1)*pitch+x+1] = sum[y*pitch+x+1]+row
    }
  }
  const radius = Math.max(12,Math.round(Math.min(w,h)/53))
  const edges:number[] = []
  for (let y=0,i=0;y<h;y++) {
    const top=Math.max(0,y-radius), bottom=Math.min(h,y+radius+1)
    for (let x=0;x<w;x++,i+=4) {
      const l=Math.max(0,x-radius), r=Math.min(w,x+radius+1)
      const bg=(sum[bottom*pitch+r]-sum[top*pitch+r]-sum[bottom*pitch+l]+sum[top*pitch+l])/((r-l)*(bottom-top))
      const red=pixels[i]-Math.max(pixels[i+1],pixels[i+2])
      const dark=(bg-pixels[i])/Math.max(bg,64)
      const value=red>17 ? 255 : Math.min(255,Math.max(0,255-(dark-.065)*825))
      pixels[i]=pixels[i+1]=pixels[i+2]=value
      if (value<110 && !(x%4) && !(y%3) && x>w*.045 && x<w*.955 && y>h*.04 && y<h*.96) edges.push(x,y)
    }
  }
  ctx.putImageData(image,0,0)
  // The correct tilt produces the strongest horizontal peaks in ink density.
  if (edges.length<500 || edges.length>w*h/14) return
  const histogram = new Uint32Array(h+2*w)
  let best=0, baseline=0, slope=0
  for (let step=-32;step<=32;step++) {
    histogram.fill(0)
    let score=0
    for (let i=0;i<edges.length;i+=2) {
      const line=Math.round((edges[i+1]-(edges[i]-w/2)*step/400+w)/5)
      score+=histogram[line]++
    }
    if (!step) baseline=score
    if (score>best) { best=score; slope=step/400 }
  }
  if (!slope || best < baseline*1.035) return
  const copy=document.createElement('canvas')
  copy.width=w;copy.height=h
  copy.getContext('2d')!.drawImage(canvas,0,0)
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,w,h)
  ctx.save()
  const fit=h/(h+w*Math.abs(slope))
  ctx.setTransform(1,-slope*fit,0,fit,0,fit*w*Math.max(0,slope))
  ctx.drawImage(copy,0,0)
  ctx.restore()
  copy.width=copy.height=0
}
