import type React from "react"
import { useState, useEffect, useRef, useCallback } from "react"

interface TorchCapabilities extends MediaTrackCapabilities {
  torch?: boolean
}

interface TorchConstraintSet extends MediaTrackConstraintSet {
  torch?: boolean
}

interface UseCameraStreamResult {
  errorMessage: string | null
  canSwitchCamera: boolean
  isMirrored: boolean
  isFlashSupported: boolean
  isFlashOn: boolean
  toggleFlash: () => Promise<void>
}

export function useCameraStream(
  facing: "environment" | "user",
  videoRef: React.RefObject<HTMLVideoElement | null>
): UseCameraStreamResult {
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [canSwitchCamera, setCanSwitchCamera] = useState<boolean>(false)
  const [isMirrored, setIsMirrored] = useState<boolean>(false)
  const [isFlashSupported, setIsFlashSupported] = useState<boolean>(false)
  const [isFlashOn, setIsFlashOn] = useState<boolean>(false)
  const videoTrackRef = useRef<MediaStreamTrack | null>(null)

  useEffect((): (() => void) => {
    let isCancelled = false
    const hasBeenCancelled = (): boolean => isCancelled
    let activeStream: MediaStream | null = null
    const videoElement = videoRef.current

    const startStream = async (): Promise<void> => {
      if (
        typeof window === "undefined" ||
        window.isSecureContext === false ||
        !("mediaDevices" in navigator)
      ) {
        setErrorMessage("Kamera membutuhkan halaman aman (https) dan browser yang didukung.")
        return
      }

      setErrorMessage(null)
      setIsFlashSupported(false)
      setIsFlashOn(false)

      try {
        const isPortrait =
          typeof window !== "undefined" && window.innerHeight >= window.innerWidth
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: isPortrait ? 720 : 1280 },
            height: { ideal: isPortrait ? 1280 : 720 },
          },
          audio: false,
        })

        if (hasBeenCancelled()) {
          stream.getTracks().forEach((track): void => {
            track.stop()
          })
          return
        }

        activeStream = stream

        if (videoRef.current !== null) {
          videoRef.current.srcObject = stream
          void videoRef.current.play().catch((): undefined => undefined)
        }

        const videoTrack = stream.getVideoTracks().at(0) ?? null
        videoTrackRef.current = videoTrack

        const capabilities =
          videoTrack !== null && typeof videoTrack.getCapabilities === "function"
            ? (videoTrack.getCapabilities() as TorchCapabilities)
            : null
        setIsFlashSupported(capabilities?.torch === true)

        const trackFacingMode = videoTrack?.getSettings().facingMode
        const isEnvironment =
          trackFacingMode === "environment" ||
          (trackFacingMode === undefined && facing === "environment")
        setIsMirrored(!isEnvironment)

        if ("enumerateDevices" in navigator.mediaDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices()
          if (!hasBeenCancelled()) {
            const videoInputs = devices.filter(
              (device): boolean => device.kind === "videoinput"
            )
            setCanSwitchCamera(videoInputs.length > 1)
          }
        }
      } catch (error: unknown) {
        if (hasBeenCancelled()) {
          return
        }

        if (error instanceof DOMException) {
          if (error.name === "NotAllowedError" || error.name === "SecurityError") {
            setErrorMessage(
              "Akses kamera diblokir. Izinkan kamera di pengaturan browser, lalu coba lagi."
            )
            return
          }
          if (error.name === "NotFoundError") {
            setErrorMessage("Kamera tidak ditemukan di perangkat ini.")
            return
          }
          if (error.name === "NotReadableError") {
            setErrorMessage(
              "Kamera sedang dipakai aplikasi lain. Tutup aplikasi itu lalu coba lagi."
            )
            return
          }
        }

        setErrorMessage("Kamera tidak bisa dibuka. Silakan coba lagi.")
      }
    }

    void startStream()

    return (): void => {
      isCancelled = true
      videoTrackRef.current = null
      if (activeStream !== null) {
        activeStream.getTracks().forEach((track): void => {
          track.stop()
        })
      }
      if (videoElement !== null) {
        videoElement.srcObject = null
      }
    }
  }, [facing, videoRef])

  const toggleFlash = useCallback(async (): Promise<void> => {
    const track = videoTrackRef.current
    if (track === null || !isFlashSupported) {
      return
    }

    const nextFlashState = !isFlashOn
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextFlashState } as TorchConstraintSet],
      })
      if (videoTrackRef.current === track) {
        setIsFlashOn(nextFlashState)
      }
    } catch {
      // Ignore hardware/browser constraint errors so the camera remains usable.
    }
  }, [isFlashOn, isFlashSupported])

  return {
    errorMessage,
    canSwitchCamera,
    isMirrored,
    isFlashSupported,
    isFlashOn,
    toggleFlash,
  }
}
