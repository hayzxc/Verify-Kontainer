"use client"

import { useState, useEffect, useCallback } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { PhotoUpload } from "./photo-upload"
import {
  Camera,
  CheckCircle2,
  AlertCircle,
  Clock,
  Save,
  CheckCircle,
  X,
  Sparkles,
  Info,
} from "lucide-react"
import type { Inspection, InspectionPhotos, PhotoValue } from "@/types/inspection"
import { normalizePhotos } from "@/types/inspection"

interface AdminPhotoEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  inspection: Inspection | null
  onInspectionUpdated: (updated: Inspection) => void
}

const CATEGORY_DEFINITIONS: {
  key: Extract<keyof InspectionPhotos, string>
  label: string
  description: string
  isMandatory: boolean
  maxPhotos: number
}[] = [
  {
    key: "containerNumber",
    label: "1. Foto Plat Nomor Kontainer",
    description: "Nomor seri kontainer (4 huruf kode + 6 digit seri + 1 check digit) dan plat CSC.",
    isMandatory: true,
    maxPhotos: 5,
  },
  {
    key: "commodity",
    label: "2. Foto Komoditi / Kargo",
    description: "Visual fisik kargo atau komoditas di dalam kontainer saat stuffing.",
    isMandatory: true,
    maxPhotos: 5,
  },
  {
    key: "shipper",
    label: "3. Foto Packing / Segel Shipper",
    description: "Dokumentasi label shipper, penanda kemasan, dan segel fisik awal kontainer.",
    isMandatory: true,
    maxPhotos: 5,
  },
  {
    key: "ispm",
    label: "4. Stempel ISPM 15 (Opsional)",
    description: "Cap sertifikasi perlakuan panas (HT) atau fumigasi pada palet kemasan kayu.",
    isMandatory: false,
    maxPhotos: 5,
  },
  {
    key: "stacking",
    label: "5. Foto Penataan / Stacking (Opsional)",
    description: "Kerapian, pengikatan (lashing), dan ketinggian susunan muatan dalam kontainer.",
    isMandatory: false,
    maxPhotos: 5,
  },
  {
    key: "slicing",
    label: "6. Foto Uji Perforasi / Moisture (Opsional)",
    description: "Hasil uji kadar air kayu, irisan sampel, atau ventilasi/perforasi kargo.",
    isMandatory: false,
    maxPhotos: 5,
  },
  {
    key: "additionalPhotos",
    label: "7. Foto Bukti Tambahan (Opsional)",
    description: "Surat jalan, segel pelayaran susulan, foto kondisi pintu, atau berkas pendukung.",
    isMandatory: false,
    maxPhotos: 10,
  },
]

export function AdminPhotoEditDialog({
  open,
  onOpenChange,
  inspection,
  onInspectionUpdated,
}: AdminPhotoEditDialogProps) {
  const [photos, setPhotos] = useState<InspectionPhotos>({
    shipper: null,
    containerNumber: null,
    commodity: null,
    ispm: null,
    stacking: null,
    slicing: null,
    additionalPhotos: [],
  })

  const [adminNotes, setAdminNotes] = useState<string>("")
  const [isSaving, setIsSaving] = useState<boolean>(false)
  const [uploadingTypes, setUploadingTypes] = useState<Set<string>>(new Set())

  // Sync photos and notes whenever dialog opens with a new inspection
  useEffect(() => {
    if (!inspection) return

    setPhotos({
      shipper: inspection.photos?.shipper ?? null,
      containerNumber: inspection.photos?.containerNumber ?? null,
      commodity: inspection.photos?.commodity ?? null,
      ispm: inspection.photos?.ispm ?? null,
      stacking: inspection.photos?.stacking ?? null,
      slicing: inspection.photos?.slicing ?? null,
      additionalPhotos: normalizePhotos(inspection.photos?.additionalPhotos),
    })

    setAdminNotes(inspection.adminNotes ?? "")
    setUploadingTypes(new Set())
    setIsSaving(false)
  }, [inspection, open])

  const handleUploadingChange = useCallback((photoType: string, isUploading: boolean) => {
    setUploadingTypes((prev) => {
      const next = new Set(prev)
      if (isUploading) next.add(photoType)
      else next.delete(photoType)
      return next
    })
  }, [])

  const handlePhotoCapture = useCallback((photoType: string, newPhotos: PhotoValue) => {
    setPhotos((prev) => ({
      ...prev,
      [photoType]: newPhotos,
    }))
  }, [])

  const isUploadingPhotos = uploadingTypes.size > 0

  const handleSave = async (targetStatus?: "approved" | "pending" | "needs_correction") => {
    if (!inspection) return

    if (isUploadingPhotos) {
      alert("Mohon tunggu sebentar, terdapat foto yang sedang diunggah ke cloud storage...")
      return
    }

    // Check if any photo failed to upload and remains in data: base64
    const hasUnuploadedPhotos = Object.values(photos).some((val) => {
      if (!val) return false
      if (typeof val === "string") return val.startsWith("data:")
      if (Array.isArray(val)) return val.some((v) => typeof v === "string" && v.startsWith("data:"))
      return false
    })

    if (hasUnuploadedPhotos) {
      alert(
        "Terdapat foto yang belum berhasil diunggah ke cloud storage (ditandai tombol 'Retry'). Silakan klik 'Retry' pada foto tersebut terlebih dahulu."
      )
      return
    }

    setIsSaving(true)
    try {
      const token = typeof window !== "undefined" ? localStorage.getItem("sessionToken") : null
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (token) headers["Authorization"] = `Bearer ${token}`

      const payload = {
        photos,
        adminNotes: adminNotes.trim() ? adminNotes.trim() : null,
        status: targetStatus ?? inspection.status,
      }

      const res = await fetch(`/api/inspections/${inspection.id}`, {
        method: "PATCH",
        credentials: "include",
        headers,
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => null)
        const errorMsg =
          errData?.error?.message || errData?.message || `Gagal menyimpan foto (Status ${res.status}).`
        throw new Error(errorMsg)
      }

      const updatedInspection: Inspection = await res.json()
      onInspectionUpdated(updatedInspection)
      alert("Dokumentasi foto inspeksi berhasil diperbarui oleh Admin!")
      onOpenChange(false)
    } catch (error: unknown) {
      console.error("[AdminPhotoEditDialog] Save error:", error)
      const msg = error instanceof Error ? error.message : "Terjadi kesalahan saat menyimpan foto."
      alert(msg)
    } finally {
      setIsSaving(false)
    }
  }

  if (!inspection) return null

  // Calculate completeness of the 6 mandatory categories
  const mandatoryCategories = CATEGORY_DEFINITIONS.filter((c) => c.isMandatory)
  const completedCount = mandatoryCategories.filter((c) => {
    const val = photos[c.key]
    return normalizePhotos(val).length > 0
  }).length
  const totalMandatory = mandatoryCategories.length

  const getStatusBadge = (status: Inspection["status"]) => {
    switch (status) {
      case "approved":
        return (
          <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1 text-[11px]">
            <CheckCircle2 className="w-3 h-3" /> Disetujui
          </Badge>
        )
      case "needs_correction":
        return (
          <Badge variant="destructive" className="gap-1 text-[11px]">
            <AlertCircle className="w-3 h-3" /> Perlu Perbaikan
          </Badge>
        )
      default:
        return (
          <Badge className="bg-amber-500 hover:bg-amber-600 text-white gap-1 text-[11px]">
            <Clock className="w-3 h-3" /> Menunggu Tinjauan
          </Badge>
        )
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex flex-col gap-0 overflow-hidden p-0 max-w-[96vw] sm:max-w-[920px] w-full max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-3.5rem)] sm:max-h-[90dvh]"
      >
        {/* Header */}
        <div className="shrink-0 flex items-start justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4 border-b border-border bg-background">
          <DialogHeader className="text-left gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="text-base sm:text-lg flex items-center gap-2">
                <Camera className="w-5 h-5 text-primary shrink-0" />
                Lengkapi & Edit Foto Inspeksi — {inspection.containerNumber || "-"}
              </DialogTitle>
              {getStatusBadge(inspection.status)}
            </div>
            <DialogDescription className="text-xs sm:text-sm text-muted-foreground">
              {inspection.shipperName} · Komoditi: {inspection.commodityType} · Oleh: {inspection.createdBy}
            </DialogDescription>
          </DialogHeader>
          <DialogClose asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
              <span className="sr-only">Tutup</span>
            </Button>
          </DialogClose>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 space-y-5">
          {/* Admin Role Permission Banner */}
          <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-lg p-3 sm:p-3.5 flex items-start gap-2.5 text-xs text-blue-900 dark:text-blue-200">
            <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold text-blue-950 dark:text-blue-100">
                Akses Otoritas Admin: Pengelolaan Foto Universal
              </p>
              <p className="text-blue-800 dark:text-blue-300 text-[11px] leading-relaxed">
                Sebagai Admin, Anda dapat menambahkan foto susulan, mengganti foto buram, atau melengkapi kategori yang kosong pada inspeksi berstatus apa pun. Foto yang Anda simpan akan langsung disinkronkan ke dokumen verifikasi PDF.
              </p>
            </div>
          </div>

          {/* Completeness Tracker Summary */}
          <div className="bg-muted/40 border border-border rounded-lg p-3 sm:p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-primary" />
                Kelengkapan Kategori Wajib
              </span>
              <span className="font-mono text-muted-foreground">
                {completedCount} dari {totalMandatory} Kategori Lengkap
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {mandatoryCategories.map((cat) => {
                const count = normalizePhotos(photos[cat.key]).length
                const isComplete = count > 0
                return (
                  <span
                    key={cat.key}
                    className={`text-[11px] px-2 py-0.5 rounded-full border flex items-center gap-1 font-medium ${
                      isComplete
                        ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300"
                        : "bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300"
                    }`}
                  >
                    {isComplete ? <CheckCircle2 className="w-3 h-3 text-emerald-600" /> : <AlertCircle className="w-3 h-3 text-rose-500" />}
                    {cat.label.replace(/^\d+\.\s*/, "").split("(")[0].trim()} ({count})
                  </span>
                )
              })}
            </div>
          </div>

          {/* Photo Categories Upload List */}
          <div className="space-y-4">
            {CATEGORY_DEFINITIONS.map((cat) => {
              const currentPhotoVal = photos[cat.key]
              const currentCount = normalizePhotos(currentPhotoVal).length
              return (
                <div key={cat.key} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs sm:text-sm font-semibold text-foreground">{cat.label}</p>
                      <p className="text-[11px] text-muted-foreground">{cat.description}</p>
                    </div>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                        currentCount > 0
                          ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200"
                          : cat.isMandatory
                          ? "bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {currentCount > 0 ? `${currentCount} Foto` : cat.isMandatory ? "Belum Ada" : "Opsional"}
                    </span>
                  </div>

                  <PhotoUpload
                    label={cat.label}
                    photoType={cat.key}
                    photo={currentPhotoVal ?? null}
                    onCapture={handlePhotoCapture}
                    maxPhotos={cat.maxPhotos}
                    allowGallery={true}
                    onUploadingChange={handleUploadingChange}
                  />
                </div>
              )
            })}
          </div>

          {/* Admin Notes / Audit Trail Input */}
          <div className="space-y-1.5 pt-3 border-t border-border">
            <label htmlFor="adminPhotoEditNotes" className="text-xs sm:text-sm font-semibold text-foreground block">
              Catatan Riwayat / Alasan Admin
            </label>
            <Textarea
              id="adminPhotoEditNotes"
              placeholder="Contoh: Foto stempel ISPM dan foto kargo dilengkapi oleh Admin berdasarkan konfirmasi berkas fisik depo Priok..."
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
              rows={3}
              className="text-xs sm:text-sm resize-none"
            />
            <p className="text-[11px] text-muted-foreground">
              Catatan ini akan tersimpan pada inspeksi dan membantu peninjauan tim verifikasi atau audit dokumen.
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <DialogFooter className="shrink-0 flex flex-col-reverse sm:flex-row items-center justify-end gap-2 px-4 py-3 sm:px-6 sm:py-4 border-t border-border bg-background">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSaving}
            className="w-full sm:w-auto text-xs sm:text-sm"
          >
            Batal
          </Button>

          {/* Actions based on inspection status */}
          {inspection.status === "approved" ? (
            <Button
              type="button"
              onClick={() => handleSave("approved")}
              disabled={isSaving || isUploadingPhotos}
              className="w-full sm:w-auto text-xs sm:text-sm bg-primary hover:bg-primary/90 text-primary-foreground font-medium"
            >
              <Save className="w-4 h-4 mr-1.5" />
              {isSaving ? "Menyimpan..." : "Simpan Pembaruan Foto"}
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleSave(inspection.status === "draft" ? undefined : inspection.status)}
                disabled={isSaving || isUploadingPhotos}
                className="w-full sm:w-auto text-xs sm:text-sm font-medium"
              >
                <Save className="w-4 h-4 mr-1.5" />
                {isSaving ? "Menyimpan..." : "Simpan Perubahan Foto"}
              </Button>
              <Button
                type="button"
                onClick={() => handleSave("approved")}
                disabled={isSaving || isUploadingPhotos}
                className="w-full sm:w-auto text-xs sm:text-sm bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
              >
                <CheckCircle className="w-4 h-4 mr-1.5" />
                {isSaving ? "Menyetujui..." : "Simpan & Setujui (Approve)"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
