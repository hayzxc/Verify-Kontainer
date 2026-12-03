"use client"

import { useState, useCallback, useRef, useEffect, type ChangeEvent, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PhotoUpload } from "./photo-upload"
import { LocationTracker } from "./location-tracker"
import { useAuth } from "@/lib/auth-context"
import { MapPin, Camera, TreePine, Plus, ImagePlus, Calendar, RotateCcw, Trash2, BookmarkPlus } from "lucide-react"
import { normalizePhotos, type InspectionData, type LocationData, type PhotoValue } from "@/types/inspection"
import { MANDATORY_SINGLE_PHOTO_KEYS, getMissingPhotoLabels } from "@/lib/validations"
import { DEFAULT_DEPO_NAME, DEPO_PRESETS, getDepoPreset, nextDepoLocation } from "@/lib/depo-locations"
import {
  getInspectionDraftKey,
  saveInspectionDraft,
  loadInspectionDraft,
  clearDraft,
  hasMeaningfulInspectionData,
} from "@/lib/draft-storage"

function buildFormData(initialData?: InspectionData): InspectionData {
  return {
    shipperName: initialData?.shipperName ?? "",
    commodityType: initialData?.commodityType ?? "",
    containerNumber: initialData?.containerNumber ?? "",
    inspectionLocationType: initialData?.inspectionLocationType ?? "",
    // The depot Select shows DEFAULT_DEPO_NAME for an empty name; store it so the payload matches the UI.
    inspectionLocationName:
      initialData?.inspectionLocationType === "depo"
        ? initialData.inspectionLocationName || DEFAULT_DEPO_NAME
        : (initialData?.inspectionLocationName ?? ""),
    verificationStage: initialData?.verificationStage ?? "awal",
    notes: initialData?.notes ?? "",
    location: initialData?.location ?? null,
    photos: {
      shipper: initialData?.photos?.shipper ?? null,
      containerNumber: initialData?.photos?.containerNumber ?? null,
      commodity: initialData?.photos?.commodity ?? null,
      ispm: initialData?.photos?.ispm ?? null,
      stacking: initialData?.photos?.stacking ?? null,
      slicing: initialData?.photos?.slicing ?? null,
      additionalPhotos: normalizePhotos(initialData?.photos?.additionalPhotos),
    },
    stackingDescription: initialData?.stackingDescription ?? "",
    slicingDescription: initialData?.slicingDescription ?? "",
  }
}

/** Next container of the same shipper visit: keep the shared fields and location, clear per-container data. */
function buildNextContainerData(previous: InspectionData): InspectionData {
  return {
    ...previous,
    containerNumber: "",
    photos: {
      shipper: null,
      containerNumber: null,
      commodity: null,
      ispm: null,
      stacking: null,
      slicing: null,
      additionalPhotos: [],
    },
    stackingDescription: "",
    slicingDescription: "",
  }
}

function normalizeContainerNumber(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase()
}

interface SubmittedSeries {
  formData: InspectionData
  customDateTime: string
  containerNumbers: string[]
}

interface InspectionFormProps {
  onSave: (data: InspectionData) => Promise<void> | void
  onSaveDraft?: (data: InspectionData) => Promise<void> | void
  onSelect: (data: InspectionData) => void
  initialData?: InspectionData & { id?: number | string; status?: string }
}

export function InspectionForm({ onSave, onSaveDraft, onSelect, initialData }: InspectionFormProps) {
  const { user } = useAuth()
  const isVerificatorOrAdmin = user?.role === "verificator" || user?.role === "admin"

  // Track photo types that are currently uploading to cloud storage
  const [uploadingTypes, setUploadingTypes] = useState<Set<string>>(new Set())
  const handleUploadingChange = (photoType: string, isUploading: boolean) => {
    setUploadingTypes((prev) => {
      const next = new Set(prev)
      if (isUploading) next.add(photoType)
      else next.delete(photoType)
      return next
    })
  }
  const isUploadingPhotos = uploadingTypes.size > 0

  const toLocalDatetimeString = (date: Date = new Date()) => {
    const pad = (n: number) => String(n).padStart(2, "0")
    const year = date.getFullYear()
    const month = pad(date.getMonth() + 1)
    const day = pad(date.getDate())
    const hours = pad(date.getHours())
    const minutes = pad(date.getMinutes())
    return `${year}-${month}-${day}T${hours}:${minutes}`
  }

  const draftKey = getInspectionDraftKey(user?.id, initialData?.id)

  const [hasRestoredDraft, setHasRestoredDraft] = useState<boolean>(() => {
    if (initialData) return false
    if (typeof window !== "undefined") {
      const saved = loadInspectionDraft(getInspectionDraftKey(user?.id))
      return Boolean(saved && hasMeaningfulInspectionData(saved.formData))
    }
    return false
  })

  const [draftRestoredAt, setDraftRestoredAt] = useState<string | null>(() => {
    if (initialData) return null
    if (typeof window !== "undefined") {
      const saved = loadInspectionDraft(getInspectionDraftKey(user?.id))
      return saved?.updatedAt || null
    }
    return null
  })

  const [customDateTime, setCustomDateTime] = useState<string>(() => {
    if (initialData?.createdAt) {
      return toLocalDatetimeString(new Date(initialData.createdAt))
    }
    if (typeof window !== "undefined") {
      const saved = loadInspectionDraft(getInspectionDraftKey(user?.id))
      if (saved?.customDateTime) return saved.customDateTime
    }
    return toLocalDatetimeString(new Date())
  })

  const [formData, setFormData] = useState<InspectionData>(() => {
    if (initialData) return buildFormData(initialData)
    if (typeof window !== "undefined") {
      const saved = loadInspectionDraft(getInspectionDraftKey(user?.id))
      if (saved && hasMeaningfulInspectionData(saved.formData)) {
        return buildFormData(saved.formData)
      }
    }
    return buildFormData(undefined)
  })

  const [seriesContainers, setSeriesContainers] = useState<string[]>(() => {
    if (initialData || typeof window === "undefined") return []
    const saved = loadInspectionDraft(getInspectionDraftKey(user?.id))
    return saved && hasMeaningfulInspectionData(saved.formData) ? (saved.savedContainerNumbers ?? []) : []
  })
  // An edit form never belongs to a series, even if one is still stored for the new-inspection form.
  const activeSeries = initialData ? [] : seriesContainers
  const [lastSubmitted, setLastSubmitted] = useState<SubmittedSeries | null>(null)

  const formDataRef = useRef(formData)
  const customDateTimeRef = useRef(customDateTime)
  const seriesContainersRef = useRef(seriesContainers)
  formDataRef.current = formData
  customDateTimeRef.current = customDateTime
  seriesContainersRef.current = seriesContainers

  useEffect(() => {
    if (initialData) {
      setFormData(buildFormData(initialData))
      if (initialData.createdAt) {
        setCustomDateTime(toLocalDatetimeString(new Date(initialData.createdAt)))
      } else {
        setCustomDateTime(toLocalDatetimeString(new Date()))
      }
      setHasRestoredDraft(false)
      setDraftRestoredAt(null)
    }
  }, [initialData])

  // Debounce local auto-save to avoid synchronous JSON serialization jank on mobile main thread
  useEffect(() => {
    if (initialData || !hasMeaningfulInspectionData(formData)) return
    const timer = setTimeout(() => {
      saveInspectionDraft(draftKey, {
        formData,
        customDateTime,
        savedContainerNumbers: seriesContainers,
        updatedAt: new Date().toISOString(),
      })
    }, 400)
    return () => clearTimeout(timer)
  }, [formData, customDateTime, seriesContainers, draftKey, initialData])

  // Synchronously save before browser unload, pagehide, or tab backgrounding
  useEffect(() => {
    if (initialData) return
    const handleSave = () => {
      if (hasMeaningfulInspectionData(formDataRef.current)) {
        saveInspectionDraft(draftKey, {
          formData: formDataRef.current,
          customDateTime: customDateTimeRef.current,
          savedContainerNumbers: seriesContainersRef.current,
          updatedAt: new Date().toISOString(),
        })
      }
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        handleSave()
      }
    }
    window.addEventListener("pagehide", handleSave)
    window.addEventListener("beforeunload", handleSave)
    document.addEventListener("visibilitychange", handleVisibilityChange)
    return () => {
      window.removeEventListener("pagehide", handleSave)
      window.removeEventListener("beforeunload", handleSave)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  }, [draftKey, initialData])

  const handleClearDraft = () => {
    if (
      confirm(
        "Hapus draf inspeksi ini dan mulai dari awal? Semua data dan foto yang belum dikirim akan dibersihkan."
      )
    ) {
      clearDraft(draftKey)
      setFormData(buildFormData(undefined))
      setCustomDateTime(toLocalDatetimeString(new Date()))
      setSeriesContainers([])
      setHasRestoredDraft(false)
      setDraftRestoredAt(null)
    }
  }

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitAction, setSubmitAction] = useState<"submit" | "submit_and_add" | "save_draft">("submit")

  const validatePhotosReady = (): boolean => {
    if (isUploadingPhotos) {
      alert("Mohon tunggu sebentar, foto sedang diunggah ke cloud storage...")
      return false
    }

    const hasUnuploadedPhotos = Object.values(formData.photos || {}).some((val) => {
      if (!val) return false
      if (typeof val === "string") return val.startsWith("data:")
      if (Array.isArray(val)) return val.some((v) => typeof v === "string" && v.startsWith("data:"))
      return false
    })

    if (hasUnuploadedPhotos) {
      alert(
        "Terdapat foto yang belum berhasil diunggah ke cloud storage (ditandai tombol 'Retry'). Silakan klik tombol 'Retry' pada foto tersebut terlebih dahulu sebelum menyimpan."
      )
      return false
    }

    return true
  }

  const buildPayload = (): InspectionData => {
    const targetDate = isVerificatorOrAdmin && customDateTime ? new Date(customDateTime) : new Date()
    return {
      ...formData,
      createdAt: targetDate.toISOString(),
      timestamp: targetDate.toLocaleString("id-ID"),
      date: targetDate.toLocaleDateString("id-ID"),
      time: targetDate.toLocaleTimeString("id-ID"),
    }
  }

  const resetFormState = () => {
    clearDraft(draftKey)
    setHasRestoredDraft(false)
    setDraftRestoredAt(null)
    setFormData(buildFormData(undefined))
    setCustomDateTime(toLocalDatetimeString(new Date()))
    setSeriesContainers([])
  }

  const handleFinishSeries = () => {
    if (!confirm("Akhiri rangkaian dan kosongkan form? Isian kontainer yang belum dikirim akan dihapus.")) return
    resetFormState()
  }

  const handleContinueSeries = () => {
    if (!lastSubmitted) return
    setFormData(buildNextContainerData(lastSubmitted.formData))
    setCustomDateTime(lastSubmitted.customDateTime)
    setSeriesContainers(lastSubmitted.containerNumbers)
    setLastSubmitted(null)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  const handleSaveDraftClick = async () => {
    if (!onSaveDraft) return
    if (!formData.shipperName?.trim()) {
      alert("Nama Shipper wajib diisi untuk menyimpan draft.")
      return
    }
    if (!formData.commodityType?.trim()) {
      alert("Silakan pilih Jenis Komoditi terlebih dahulu.")
      return
    }
    if (!validatePhotosReady()) return

    setSubmitAction("save_draft")
    setIsSubmitting(true)
    try {
      await onSaveDraft(buildPayload())
      resetFormState()
    } catch (error) {
      console.error("Error saving draft:", error)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleInputChange = (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target
    setFormData((prev) => ({ ...prev, [name]: value }))
  }

  const handlePhotoCapture = useCallback((photoType: string, photo: PhotoValue) => {
    setFormData((prev) => ({
      ...prev,
      photos: { ...prev.photos, [photoType]: photo },
    }))
  }, [])

  const handleLocationUpdate = (location: LocationData) => {
    setFormData((prev) => ({ ...prev, location }))
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()

    // 1. Validate required fields
    if (!formData.shipperName?.trim()) {
      alert("Nama Shipper wajib diisi.")
      return
    }
    if (!formData.containerNumber?.trim()) {
      alert("Nomor Container wajib diisi.")
      return
    }
    const containerKey = normalizeContainerNumber(formData.containerNumber)
    if (activeSeries.some((saved) => normalizeContainerNumber(saved) === containerKey)) {
      alert(`Nomor kontainer ${formData.containerNumber.trim()} sudah disimpan di rangkaian ini.`)
      return
    }
    if (!formData.commodityType?.trim()) {
      alert("Silakan pilih Jenis Komoditi terlebih dahulu.")
      return
    }

    if (!validatePhotosReady()) return

    const missingPhotos = getMissingPhotoLabels(formData.photos, MANDATORY_SINGLE_PHOTO_KEYS)
    if (missingPhotos.length > 0) {
      alert(`Foto berikut wajib diisi sebelum mengirim inspeksi: ${missingPhotos.join(", ")}`)
      return
    }

    setIsSubmitting(true)

    const targetDate = isVerificatorOrAdmin && customDateTime ? new Date(customDateTime) : new Date()
    const inspection = buildPayload()

    try {
      // Await saving to backend before modifying local state
      await onSave(inspection)
      onSelect(inspection)

      const sentContainers = [...activeSeries, formData.containerNumber.trim()]
      if (submitAction === "submit_and_add") {
        const nextData = buildNextContainerData(formData)
        setFormData(nextData)
        setSeriesContainers(sentContainers)
        setLastSubmitted(null)
        setHasRestoredDraft(false)
        setDraftRestoredAt(null)
        if (!initialData) {
          saveInspectionDraft(draftKey, {
            formData: nextData,
            customDateTime,
            savedContainerNumbers: sentContainers,
            updatedAt: new Date().toISOString(),
          })
        }
      } else {
        // Editing a submitted inspection is not part of a visit, so it cannot be continued.
        const canContinue = !initialData?.id || initialData.status === "draft"
        resetFormState()
        setLastSubmitted(canContinue ? { formData, customDateTime, containerNumbers: sentContainers } : null)
        void targetDate
      }
    } catch (error) {
      console.error("Error saving inspection:", error)
      // Do not clear formData on failure so user does not lose input
    } finally {
      setIsSubmitting(false)
    }
  }

  const isWoodCommodity = formData.commodityType === "kayu"

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>
            {initialData?.id
              ? initialData.status === "draft"
                ? `Lanjutkan Draft Inspeksi ${initialData.containerNumber ? `(${initialData.containerNumber})` : ""}`
                : `Edit Inspeksi Kontainer ${initialData.containerNumber ? `(${initialData.containerNumber})` : ""}`
              : "Entri Inspeksi Kontainer"}
          </CardTitle>
          <CardDescription>
            {initialData?.id
              ? initialData.status === "draft"
                ? "Lengkapi data, nomor kontainer, foto, dan GPS lalu kirim ke Admin"
                : "Perbarui data dan foto bukti inspeksi kontainer"
              : "Buat catatan inspeksi baru atau simpan ke draft sebelum ke lapangan"}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {activeSeries.length > 0 && (
            <section
              aria-label="Rangkaian kontainer"
              className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
            >
              <div className="space-y-0.5 min-w-0">
                <p className="font-semibold text-blue-950 dark:text-blue-100">
                  Rangkaian {formData.shipperName || "shipper"}: {activeSeries.length} kontainer sudah dikirim
                </p>
                <p className="text-blue-800 dark:text-blue-200 break-words">{activeSeries.join(", ")}</p>
                <p className="text-muted-foreground">Sedang mengisi kontainer ke-{activeSeries.length + 1}.</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleFinishSeries}
                className="h-8 text-xs shrink-0 self-end sm:self-auto"
              >
                Selesai, Mulai Inspeksi Baru
              </Button>
            </section>
          )}
          {hasRestoredDraft && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-lg p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
              <div className="flex items-start sm:items-center gap-2.5">
                <RotateCcw className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                <div>
                  <p className="font-bold text-amber-900 dark:text-amber-200">
                    Draf Inspeksi Tersimpan Telah Dipulihkan
                  </p>
                  <p className="text-amber-700 dark:text-amber-300 text-[11px] mt-0.5">
                    Data isian dan foto yang telah Anda ambil sebelum browser ditutup berhasil dipulihkan otomatis
                    {draftRestoredAt ? ` (${new Date(draftRestoredAt).toLocaleTimeString("id-ID")})` : ""}.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleClearDraft}
                  className="h-7 text-xs border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1 text-red-600" />
                  Hapus Draf & Mulai Baru
                </Button>
              </div>
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="shipperName">Nama Shipper</Label>
                <Input
                  id="shipperName"
                  name="shipperName"
                  placeholder="Masukkan nama shipper"
                  value={formData.shipperName}
                  onChange={handleInputChange}
                  required
                  className="mt-2"
                />
              </div>

              <div>
                <Label htmlFor="containerNumber">Nomor Container</Label>
                <Input
                  id="containerNumber"
                  name="containerNumber"
                  placeholder="Contoh: ABCD1234567"
                  value={formData.containerNumber}
                  onChange={handleInputChange}
                  required
                  className="mt-2"
                />
              </div>

              <div>
                <Label htmlFor="verificationStage">Tahap Verifikasi</Label>
                <Select
                  value={formData.verificationStage || "awal"}
                  onValueChange={(value) => setFormData((prev) => ({ ...prev, verificationStage: value as "awal" | "akhir" }))}
                >
                  <SelectTrigger className="mt-2">
                    <SelectValue placeholder="Pilih Tahap Verifikasi" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="awal">
                      <span className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
                        Verifikasi Awal
                      </span>
                    </SelectItem>
                    <SelectItem value="akhir">
                      <span className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                        Verifikasi Akhir
                      </span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="commodityType">Jenis Komoditi</Label>
                <Select
                  value={formData.commodityType}
                  onValueChange={(value) => setFormData((prev) => ({ ...prev, commodityType: value }))}
                >
                  <SelectTrigger className="mt-2">
                    <SelectValue placeholder="Pilih komoditi" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="kayu">Kayu</SelectItem>
                    <SelectItem value="furniture">Furniture</SelectItem>
                    <SelectItem value="elektronik">Elektronik</SelectItem>
                    <SelectItem value="tekstil">Tekstil</SelectItem>
                    <SelectItem value="lainnya">Lainnya</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="inspectionLocationType">Tipe Lokasi Pemeriksaan</Label>
                <Select
                  value={formData.inspectionLocationType || ""}
                  onValueChange={(value) => setFormData((prev) => {
                    const nextType = value as "depo" | "pabrik"
                    if (nextType === "pabrik") {
                      return {
                        ...prev,
                        inspectionLocationType: nextType,
                        inspectionLocationName: "",
                        location: prev.location?.source === "depo_preset" ? null : prev.location,
                      }
                    }
                    const nextName = getDepoPreset(prev.inspectionLocationName)?.name ?? DEFAULT_DEPO_NAME
                    const nextLocation = nextDepoLocation({ role: user?.role, current: prev.location, depoName: nextName })
                    return {
                      ...prev,
                      inspectionLocationType: nextType,
                      inspectionLocationName: nextName,
                      location: nextLocation,
                    }
                  })}
                >
                  <SelectTrigger className="mt-2">
                    <SelectValue placeholder="Pilih Tipe Lokasi (Depo / Pabrik)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="depo">Depo</SelectItem>
                    <SelectItem value="pabrik">Pabrik</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {formData.inspectionLocationType === "depo" && (
                <div>
                  <Label htmlFor="inspectionLocationName">Pilih Depo</Label>
                  <Select
                    value={formData.inspectionLocationName || DEFAULT_DEPO_NAME}
                    onValueChange={(value) => setFormData((prev) => ({
                      ...prev,
                      inspectionLocationName: value,
                      location: nextDepoLocation({ role: user?.role, current: prev.location, depoName: value }),
                    }))}
                  >
                    <SelectTrigger className="mt-2">
                      <SelectValue placeholder="Pilih Depo" />
                    </SelectTrigger>
                    <SelectContent>
                      {DEPO_PRESETS.map((preset) => (
                        <SelectItem key={preset.name} value={preset.name}>
                          {preset.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {formData.inspectionLocationType === "pabrik" && (
                <div>
                  <Label htmlFor="inspectionLocationName">Nama / Detail Pabrik</Label>
                  <Input
                    id="inspectionLocationName"
                    name="inspectionLocationName"
                    placeholder="Masukkan nama / lokasi pabrik"
                    value={formData.inspectionLocationName || ""}
                    onChange={handleInputChange}
                    className="mt-2"
                  />
                </div>
              )}
            </div>

            <div>
              <Label htmlFor="notes">Catatan Tambahan</Label>
              <Textarea
                id="notes"
                name="notes"
                placeholder="Tambahkan catatan atau observasi khusus"
                value={formData.notes}
                onChange={handleInputChange}
                className="mt-2 min-h-24"
              />
            </div>

            {/* Custom Upload Date & Time (Khusus Petugas Verifikator / Admin) */}
            {isVerificatorOrAdmin && (
              <div className="p-3.5 sm:p-4 rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/20 space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    <Label htmlFor="customDateTime" className="text-xs sm:text-sm font-semibold text-amber-950 dark:text-amber-100">
                      Waktu Upload & Inspeksi (Khusus Verifikator)
                    </Label>
                  </div>
                  <span className="text-[10px] bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300 px-2 py-0.5 rounded-full font-medium">
                    Upload Galeri & Tanggal Kustom Aktif
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Jika foto diunggah manual dari galeri ponsel/perangkat, Anda dapat menyesuaikan tanggal dan jam pengambilan foto di bawah ini.
                </p>
                <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap pt-1">
                  <Input
                    id="customDateTime"
                    type="datetime-local"
                    value={customDateTime}
                    onChange={(e) => setCustomDateTime(e.target.value)}
                    className="text-xs sm:text-sm max-w-xs bg-background"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setCustomDateTime(toLocalDatetimeString(new Date()))}
                    className="text-xs h-9"
                  >
                    Set Waktu Sekarang
                  </Button>
                </div>
              </div>
            )}

            <div className="pt-4 border-t border-border">
              <h3 className="font-semibold mb-3 text-sm sm:text-base flex items-center gap-2">
                <Camera className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
                Dokumentasi Utama
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <PhotoUpload
                  label="Foto Container"
                  photoType="containerNumber"
                  photo={formData.photos.containerNumber}
                  onCapture={handlePhotoCapture}
                  onUploadingChange={handleUploadingChange}
                  required
                />
                <PhotoUpload
                  label="Foto Komoditi"
                  photoType="commodity"
                  photo={formData.photos.commodity}
                  onCapture={handlePhotoCapture}
                  onUploadingChange={handleUploadingChange}
                  required
                />
                <PhotoUpload
                  label="Foto Packing"
                  photoType="shipper"
                  photo={formData.photos.shipper}
                  onCapture={handlePhotoCapture}
                  onUploadingChange={handleUploadingChange}
                  required
                />
                <PhotoUpload
                  label="Foto Stempel ISPM"
                  photoType="ispm"
                  photo={formData.photos.ispm}
                  onCapture={handlePhotoCapture}
                  onUploadingChange={handleUploadingChange}
                />
              </div>
            </div>

            {isWoodCommodity && (
              <div className="pt-4 border-t border-border">
                <h3 className="font-semibold mb-3 text-sm sm:text-base flex items-center gap-2">
                  <TreePine className="w-4 h-4 sm:w-5 sm:h-5 text-amber-600" />
                  Dokumentasi Khusus Kayu
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-3">
                    <PhotoUpload
                      label="Foto Stacking"
                      photoType="stacking"
                      photo={formData.photos.stacking}
                      onCapture={handlePhotoCapture}
                      onUploadingChange={handleUploadingChange}
                    />
                    <div>
                      <Label htmlFor="stackingDescription" className="text-xs sm:text-sm font-medium">Deskripsi Stacking</Label>
                      <Textarea
                        id="stackingDescription"
                        name="stackingDescription"
                        placeholder="Deskripsikan kondisi stacking kayu..."
                        value={formData.stackingDescription}
                        onChange={handleInputChange}
                        className="mt-1.5 min-h-20 text-xs sm:text-sm"
                      />
                    </div>
                  </div>

                  <div className="space-y-3">
                    <PhotoUpload
                      label="Foto Perforasi"
                      photoType="slicing"
                      photo={formData.photos.slicing}
                      onCapture={handlePhotoCapture}
                      onUploadingChange={handleUploadingChange}
                    />
                    <div>
                      <Label htmlFor="slicingDescription" className="text-xs sm:text-sm font-medium">Deskripsi Perforasi</Label>
                      <Textarea
                        id="slicingDescription"
                        name="slicingDescription"
                        placeholder="Deskripsikan kondisi perforasi kayu..."
                        value={formData.slicingDescription}
                        onChange={handleInputChange}
                        className="mt-1.5 min-h-20 text-xs sm:text-sm"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Additional Documentation Photos */}
            <div className="pt-4 border-t border-border">
              <h3 className="font-semibold mb-3 text-sm sm:text-base flex items-center gap-2">
                <ImagePlus className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-500" />
                Dokumentasi Tambahan
              </h3>
              <p className="text-xs text-muted-foreground mb-3">
                Foto bukti tambahan yang tidak termasuk kategori utama di atas (opsional).
              </p>
              <PhotoUpload
                label="Foto Tambahan"
                photoType="additionalPhotos"
                photo={formData.photos.additionalPhotos || null}
                onCapture={handlePhotoCapture}
                onUploadingChange={handleUploadingChange}
                maxPhotos={10}
              />
            </div>

            <div className="pt-4 border-t border-border">
              <h3 className="font-semibold mb-3 text-sm sm:text-base flex items-center gap-2">
                <MapPin className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
                Lokasi & Waktu
              </h3>
              <LocationTracker
                onLocationUpdate={handleLocationUpdate}
                location={formData.location}
                selectedDepoName={formData.inspectionLocationType === "depo" ? (formData.inspectionLocationName || DEFAULT_DEPO_NAME) : undefined}
              />
            </div>

            <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 pt-4">
              <Button
                type="submit"
                disabled={isSubmitting || isUploadingPhotos}
                onClick={() => setSubmitAction("submit")}
                className="w-full sm:w-auto h-11 text-sm font-medium"
              >
                {isUploadingPhotos
                  ? "Mengunggah Foto..."
                  : isSubmitting && submitAction === "submit"
                  ? "Menyimpan..."
                  : initialData?.id
                  ? initialData.status === "draft"
                    ? "Kirim Inspeksi Ke Admin"
                    : user?.role === "admin"
                    ? "Simpan Perubahan Inspeksi"
                    : "Kirim Ulang Perbaikan Ke Admin"
                  : "Kirim Inspeksi Ke Admin"}
              </Button>
              {onSaveDraft && (!initialData?.id || initialData.status === "draft") && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isSubmitting || isUploadingPhotos}
                  onClick={handleSaveDraftClick}
                  className="w-full sm:w-auto h-11 text-sm font-medium gap-2"
                >
                  <BookmarkPlus className="w-4 h-4" />
                  {isSubmitting && submitAction === "save_draft"
                    ? "Menyimpan Draft..."
                    : initialData?.status === "draft"
                    ? "Simpan Perubahan Draft"
                    : "Simpan ke Draft"}
                </Button>
              )}
              {!initialData?.id && (
                <Button
                  type="submit"
                  variant="outline"
                  disabled={isSubmitting || isUploadingPhotos}
                  onClick={() => setSubmitAction("submit_and_add")}
                  className="w-full sm:w-auto h-11 text-sm font-medium"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  Simpan & Tambah Kontainer Lagi
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {lastSubmitted && !initialData && activeSeries.length === 0 && (
        <Card className="border-dashed border-2 bg-muted/30">
          <CardContent className="pt-6 text-center">
            <p className="text-sm text-muted-foreground mb-4">
              Baru saja menyimpan inspeksi untuk <strong>{lastSubmitted.formData.shipperName}</strong>.
              <br />
              Ingin menambahkan kontainer lain untuk shipper ini?
            </p>
            <Button type="button" onClick={handleContinueSeries} variant="outline" className="gap-2">
              <Plus className="w-4 h-4" />
              Tambah Kontainer Lain (Shipper Sama)
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
