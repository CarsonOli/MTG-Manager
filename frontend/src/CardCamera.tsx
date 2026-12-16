import { useEffect, useRef, useState } from 'react'

// Keep the camera stream local, releasing it on cancel, capture, or navigation.
export function CardCamera({ onCapture, onClose }: { onCapture: (file: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let closed = false
    let stream: MediaStream | undefined
    async function open() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: {
          facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 },
        }, audio: false })
        if (closed) stream.getTracks().forEach(track => track.stop())
        else if (video.current) video.current.srcObject = stream
      } catch { if (!closed) setError('Camera preview is unavailable. Use the device camera below or choose an existing photo.') }
    }
    void open()
    return () => { closed = true; stream?.getTracks().forEach(track => track.stop()) }
  }, [])

  async function capture() {
    const frame = video.current
    if (!frame?.videoWidth) return
    const canvas = document.createElement('canvas')
    canvas.width = frame.videoWidth
    canvas.height = frame.videoHeight
    canvas.getContext('2d')?.drawImage(frame, 0, 0)
    canvas.toBlob(blob => {
      if (blob && frame.isConnected) onCapture(new File([blob], 'cards.jpg', { type: 'image/jpeg' }))
    }, 'image/jpeg', 0.96)
  }

  return <div className="scan-camera">
    {error ? <><p role="status">{error}</p><label>Device camera
      <input type="file" accept="image/*" capture="environment"
        onChange={e => { if (e.target.files?.[0]) onCapture(e.target.files[0]) }} /></label></>
      : <><video ref={video} autoPlay playsInline muted onLoadedData={() => setReady(true)} />
        <button className="button-primary" disabled={!ready} onClick={capture}>Capture photo</button></>}
    <button className="button-text" onClick={onClose}>Close camera</button>
  </div>
}
