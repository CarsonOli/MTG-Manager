type ContrastLimits = {
  darkBackground: number
  darkContrast: number
  lightBackground: number
  lightContrast: number
  lightPixel: number
}

// The integral image gives each pixel its local mean in constant time.
// Bit 0 marks dark strokes on light frames; bit 1 marks light strokes on dark frames.
export function localContrast(frame: ImageData, radius: number, limits: ContrastLimits) {
  const { width, height } = frame
  const gray = new Uint8Array(width * height)
  const stride = width + 1
  const sums = new Uint32Array(stride * (height + 1))
  for (let y = 0; y < height; y++) {
    let row = 0
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      gray[i] = (frame.data[i * 4] * 77 + frame.data[i * 4 + 1] * 150 + frame.data[i * 4 + 2] * 29) >> 8
      row += gray[i]
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row
    }
  }
  const ink = new Uint8Array(gray.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const l = Math.max(0, x - radius), r = Math.min(width, x + radius + 1)
      const t = Math.max(0, y - radius), b = Math.min(height, y + radius + 1)
      const sum = sums[b * stride + r] - sums[t * stride + r] - sums[b * stride + l] + sums[t * stride + l]
      const mean = sum / ((r - l) * (b - t))
      const dark = mean > limits.darkBackground && mean - gray[i] > limits.darkContrast
      const light = mean < limits.lightBackground && gray[i] - mean > limits.lightContrast && gray[i] > limits.lightPixel
      ink[i] = Number(dark) | (Number(light) << 1)
    }
  }
  return ink
}
