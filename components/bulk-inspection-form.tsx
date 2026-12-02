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
import { MapPin, Camera, TreePine, Upload, ImagePlus, Calendar, RotateCcw, Trash2, BookmarkPlus } from "lucide-react"
import type { BulkInspectionData, LocationData, PhotoValue } from "@/types/inspection"
import { MANDATORY_BULK_PHOTO_KEYS, getMissingPhotoLabels } from "@/lib/validations"
import {
    getBulkInspectionDraftKey,
    saveBulkInspectionDraft,
    loadBulkInspectionDraft,
    clearDraft,
    hasMeaningfulBulkData,
} from "@/lib/draft-storage"

interface BulkInspectionFormProps {
    onSave: (data: BulkInspectionData) => Promise<void> | void
    onSaveDraft?: (data: BulkInspectionData) => Promise<void> | void
}

export function BulkInspectionForm({ onSave, onSaveDraft }: BulkInspectionFormProps) {
    const { user } = useAuth()
    const isVerificatorOrAdmin = user?.role === "verificator" || user?.role === "admin"

    const [uploadingTypes, setUploadingTypes] = useState<Set<string>>(new Set())
    const handleUploadingChange = useCallback((photoType: string, isUploading: boolean) => {
        setUploadingTypes((prev) => {
            const next = new Set(prev)
            if (isUploading) next.add(photoType)
            else next.delete(photoType)
            return next
        })
    }, [])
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

    const createInitialFormState = (): Omit<BulkInspectionData, "containerNumbers"> & { containerNumbersText: string } => ({
        shipperName: "",
        commodityType: "",
        inspectionLocationType: "",
        inspectionLocationName: "",
        verificationStage: "awal",
        containerNumbersText: "",
        notes: "",
        location: null,
        photos: {
            shipper: null,
            commodity: null,
            ispm: null,
            stacking: null,
            slicing: null,
            additionalPhotos: [],
        },
        stackingDescription: "",
        slicingDescription: "",
    })

    const draftKey = getBulkInspectionDraftKey(user?.id)

    const [hasRestoredDraft, setHasRestoredDraft] = useState<boolean>(() => {
        if (typeof window !== "undefined") {
            const saved = loadBulkInspectionDraft(getBulkInspectionDraftKey(user?.id))
            return Boolean(saved && hasMeaningfulBulkData(saved.formData))
        }
        return false
    })

    const [draftRestoredAt, setDraftRestoredAt] = useState<string | null>(() => {
        if (typeof window !== "undefined") {
            const saved = loadBulkInspectionDraft(getBulkInspectionDraftKey(user?.id))
            return saved?.updatedAt || null
        }
        return null
    })

    const [customDateTime, setCustomDateTime] = useState<string>(() => {
        if (typeof window !== "undefined") {
            const saved = loadBulkInspectionDraft(getBulkInspectionDraftKey(user?.id))
            if (saved?.customDateTime) return saved.customDateTime
        }
        return toLocalDatetimeString(new Date())
    })

    const [formData, setFormData] = useState<Omit<BulkInspectionData, "containerNumbers"> & { containerNumbersText: string }>(() => {
        if (typeof window !== "undefined") {
            const saved = loadBulkInspectionDraft(getBulkInspectionDraftKey(user?.id))
            if (saved && hasMeaningfulBulkData(saved.formData)) {
                return saved.formData
            }
        }
        return createInitialFormState()
    })

    const formDataRef = useRef(formData)
    const customDateTimeRef = useRef(customDateTime)
    formDataRef.current = formData
    customDateTimeRef.current = customDateTime

    // Debounce local auto-save to avoid synchronous JSON serialization jank on mobile main thread
    useEffect(() => {
        if (!hasMeaningfulBulkData(formData)) return
        const timer = setTimeout(() => {
            saveBulkInspectionDraft(draftKey, {
                formData,
                customDateTime,
                updatedAt: new Date().toISOString(),
            })
        }, 400)
        return () => clearTimeout(timer)
    }, [formData, customDateTime, draftKey])

    // Synchronously save before browser unload, pagehide, or tab backgrounding
    useEffect(() => {
        const handleSave = () => {
            if (hasMeaningfulBulkData(formDataRef.current)) {
                saveBulkInspectionDraft(draftKey, {
                    formData: formDataRef.current,
                    customDateTime: customDateTimeRef.current,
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
    }, [draftKey])

    const handleClearDraft = () => {
        if (
            confirm(
                "Hapus draf inspeksi massal ini dan mulai dari awal? Semua data dan foto yang belum dikirim akan dibersihkan."
            )
        ) {
            clearDraft(draftKey)
            setFormData(createInitialFormState())
            setCustomDateTime(toLocalDatetimeString(new Date()))
            setHasRestoredDraft(false)
            setDraftRestoredAt(null)
        }
    }

    const [isSubmitting, setIsSubmitting] = useState(false)
    const [submitAction, setSubmitAction] = useState<"submit" | "draft">("submit")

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

    const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (!file) return

        const text = await file.text()
        setFormData(prev => ({ ...prev, containerNumbersText: text }))
    }

    const buildValidatedBulkData = (requireMandatoryPhotos: boolean): BulkInspectionData | null => {
        if (!formData.shipperName?.trim()) {
            alert("Nama Pengirim (Shipper) wajib diisi.")
            return null
        }

        if (!formData.commodityType?.trim()) {
            alert("Silakan pilih Jenis Komoditi terlebih dahulu.")
            return null
        }

        const containerNumbers = formData.containerNumbersText
            .split(/[\n,]+/) // Split by newline or comma
            .map(s => s.trim())
            .filter(s => s.length > 0)

        if (containerNumbers.length === 0) {
            alert("Mohon masukkan minimal satu nomor kontainer.")
            return null
        }

        if (isUploadingPhotos) {
            alert("Mohon tunggu sebentar, foto sedang diunggah ke cloud storage...")
            return null
        }

        const hasUnuploadedPhotos = Object.values(formData.photos || {}).some((val) => {
            if (!val) return false
            if (typeof val === "string") return val.startsWith("data:")
            if (Array.isArray(val)) return val.some((v) => typeof v === "string" && v.startsWith("data:"))
            return false
        })

        if (hasUnuploadedPhotos) {
            alert("Beberapa foto gagal diunggah ke cloud storage. Silakan hapus dan ambil/unggah ulang foto yang bermasalah sebelum menyimpan.")
            return null
        }

        if (requireMandatoryPhotos) {
            const missingPhotos = getMissingPhotoLabels(formData.photos, MANDATORY_BULK_PHOTO_KEYS)
            if (missingPhotos.length > 0) {
                alert(`Foto berikut wajib diisi sebelum mengirim inspeksi: ${missingPhotos.join(", ")}`)
                return null
            }
        }

        const targetDate = isVerificatorOrAdmin && customDateTime ? new Date(customDateTime) : new Date()

        return {
            shipperName: formData.shipperName.trim(),
            commodityType: formData.commodityType,
            inspectionLocationType: formData.inspectionLocationType,
            inspectionLocationName: formData.inspectionLocationName,
            verificationStage: formData.verificationStage || "awal",
            containerNumbers,
            notes: formData.notes,
            location: formData.location,
            photos: formData.photos,
            stackingDescription: formData.stackingDescription,
            slicingDescription: formData.slicingDescription,
            createdAt: targetDate.toISOString(),
        }
    }

    const resetBulkState = () => {
        clearDraft(draftKey)
        setHasRestoredDraft(false)
        setDraftRestoredAt(null)
        setFormData(createInitialFormState())
        setCustomDateTime(toLocalDatetimeString(new Date()))
    }

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault()
        const bulkData = buildValidatedBulkData(true)
        if (!bulkData) return

        setSubmitAction("submit")
        setIsSubmitting(true)
        try {
            await onSave(bulkData)
            resetBulkState()
        } catch (error) {
            console.error("Error preparing bulk inspection:", error)
        } finally {
            setIsSubmitting(false)
        }
    }

    const handleSaveDraftClick = async () => {
        if (!onSaveDraft) return
        const bulkData = buildValidatedBulkData(false)
        if (!bulkData) return

        setSubmitAction("draft")
        setIsSubmitting(true)
        try {
            await onSaveDraft(bulkData)
            resetBulkState()
        } catch (error) {
            console.error("Error saving bulk draft:", error)
        } finally {
            setIsSubmitting(false)
        }
    }

    const isWoodCommodity = formData.commodityType === "kayu"

    return (
        <div className="space-y-6">
            <Card>
                <CardHeader>
                    <CardTitle>Entri Inspeksi Massal</CardTitle>
                    <CardDescription>Buat beberapa inspeksi untuk pengirim yang sama</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    {hasRestoredDraft && (
                        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-lg p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                            <div className="flex items-start sm:items-center gap-2.5">
                                <RotateCcw className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                                <div>
                                    <p className="font-bold text-amber-900 dark:text-amber-200">
                                        Draf Inspeksi Massal Tersimpan Telah Dipulihkan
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
                                <Label htmlFor="shipperName">Nama Pengirim (Shipper)</Label>
                                <Input
                                    id="shipperName"
                                    name="shipperName"
                                    value={formData.shipperName}
                                    onChange={handleInputChange}
                                    placeholder="Contoh: PT. Sumber Makmur"
                                    className="mt-2"
                                    required
                                />
                            </div>

                            <div>
                                <Label htmlFor="bulkVerificationStage">Tahap Verifikasi</Label>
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
                                    onValueChange={(value) => setFormData((prev) => ({
                                        ...prev,
                                        inspectionLocationType: value as "depo" | "pabrik",
                                        inspectionLocationName: value === "depo" ? "Depo SPP" : ""
                                    }))}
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
                                        value={formData.inspectionLocationName || "Depo SPP"}
                                        onValueChange={(value) => setFormData((prev) => ({ ...prev, inspectionLocationName: value }))}
                                    >
                                        <SelectTrigger className="mt-2">
                                            <SelectValue placeholder="Pilih Depo" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="Depo SPP">Depo SPP</SelectItem>
                                            <SelectItem value="Depo Patriot">Depo Patriot</SelectItem>
                                            <SelectItem value="Depo DSS">Depo DSS</SelectItem>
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
                            <Label htmlFor="containerNumbersText" className="flex justify-between items-center">
                                <span>Nomor Container (Satu per baris atau pisahkan dengan koma)</span>
                                <div className="flex items-center gap-2">
                                    <Label htmlFor="file-upload" className="cursor-pointer text-xs text-primary hover:underline flex items-center gap-1">
                                        <Upload className="w-3 h-3" /> Unggah Teks/CSV
                                    </Label>
                                    <Input
                                        id="file-upload"
                                        type="file"
                                        accept=".txt,.csv"
                                        className="hidden"
                                        onChange={handleFileUpload}
                                    />
                                </div>
                            </Label>
                            <Textarea
                                id="containerNumbersText"
                                name="containerNumbersText"
                                placeholder="ABCD1234567&#10;WXYZ9876543"
                                value={formData.containerNumbersText}
                                onChange={handleInputChange}
                                required
                                className="mt-2 min-h-32 font-mono"
                            />
                            <p className="text-xs text-muted-foreground mt-1">
                                Terdeteksi: {formData.containerNumbersText.split(/[\n,]+/).filter(s => s.trim().length > 0).length} kontainer
                            </p>
                        </div>

                        <div>
                            <Label htmlFor="notes">Catatan Tambahan (Berbagi)</Label>
                            <Textarea
                                id="notes"
                                name="notes"
                                placeholder="Tambahkan catatan untuk semua kontainer ini"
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
                                        <Label htmlFor="bulkCustomDateTime" className="text-xs sm:text-sm font-semibold text-amber-950 dark:text-amber-100">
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
                                        id="bulkCustomDateTime"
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
                            <h3 className="font-semibold mb-4 flex items-center gap-2">
                                <Camera className="w-5 h-5" />
                                Dokumentasi Berbagi
                            </h3>
                            <p className="text-sm text-muted-foreground mb-4">
                                Foto-foto ini akan diterapkan ke SEMUA kontainer dalam unggahan massal ini.
                            </p>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {/* No Container Number Photo here */}
                                <PhotoUpload
                                    label="Foto Komoditi"
                                    photoType="commodity"
                                    photo={formData.photos.commodity || null}
                                    onCapture={handlePhotoCapture}
                                    onUploadingChange={handleUploadingChange}
                                    required
                                />
                                <PhotoUpload
                                    label="Foto Packing"
                                    photoType="shipper"
                                    photo={formData.photos.shipper || null}
                                    onCapture={handlePhotoCapture}
                                    onUploadingChange={handleUploadingChange}
                                    required
                                />
                                <PhotoUpload
                                    label="Foto ISPM"
                                    photoType="ispm"
                                    photo={formData.photos.ispm || null}
                                    onCapture={handlePhotoCapture}
                                    onUploadingChange={handleUploadingChange}
                                />
                            </div>
                        </div>

                        {isWoodCommodity && (
                            <div className="pt-4 border-t border-border">
                                <h3 className="font-semibold mb-4 flex items-center gap-2">
                                    <TreePine className="w-5 h-5" />
                                    Dokumentasi Khusus Kayu (Berbagi)
                                </h3>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div className="space-y-3">
                                        <PhotoUpload
                                            label="Foto Stacking"
                                            photoType="stacking"
                                            photo={formData.photos.stacking || null}
                                            onCapture={handlePhotoCapture}
                                            onUploadingChange={handleUploadingChange}
                                        />
                                        <div>
                                            <Label htmlFor="stackingDescription">Deskripsi Stacking</Label>
                                            <Textarea
                                                id="stackingDescription"
                                                name="stackingDescription"
                                                placeholder="Deskripsikan kondisi stacking..."
                                                value={formData.stackingDescription}
                                                onChange={handleInputChange}
                                                className="mt-2 min-h-20"
                                            />
                                        </div>
                                    </div>

                                    <div className="space-y-3">
                                        <PhotoUpload
                                            label="Foto Perforasi"
                                            photoType="slicing"
                                            photo={formData.photos.slicing || null}
                                            onCapture={handlePhotoCapture}
                                            onUploadingChange={handleUploadingChange}
                                        />
                                        <div>
                                            <Label htmlFor="slicingDescription">Deskripsi Perforasi</Label>
                                            <Textarea
                                                id="slicingDescription"
                                                name="slicingDescription"
                                                placeholder="Deskripsikan kondisi perforasi..."
                                                value={formData.slicingDescription}
                                                onChange={handleInputChange}
                                                className="mt-2 min-h-20"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Additional Documentation Photos */}
                        <div className="pt-4 border-t border-border">
                            <h3 className="font-semibold mb-4 flex items-center gap-2">
                                <ImagePlus className="w-5 h-5 text-indigo-500" />
                                Dokumentasi Tambahan (Berbagi)
                            </h3>
                            <p className="text-sm text-muted-foreground mb-4">
                                Foto bukti tambahan untuk SEMUA kontainer (opsional).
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
                            <h3 className="font-semibold mb-4 flex items-center gap-2">
                                <MapPin className="w-5 h-5" />
                                Lokasi & Waktu
                            </h3>
                            <LocationTracker onLocationUpdate={handleLocationUpdate} location={formData.location} />
                        </div>

                        <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t border-border">
                            <Button type="submit" disabled={isSubmitting || isUploadingPhotos} className="flex-1 h-11">
                                {isUploadingPhotos
                                    ? "Mengunggah Foto..."
                                    : isSubmitting && submitAction === "submit"
                                    ? "Memproses..."
                                    : "Buat Inspeksi Massal"}
                            </Button>
                            {onSaveDraft && (
                                <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={isSubmitting || isUploadingPhotos}
                                    onClick={handleSaveDraftClick}
                                    className="sm:w-auto h-11 gap-2"
                                >
                                    <BookmarkPlus className="w-4 h-4" />
                                    {isSubmitting && submitAction === "draft" ? "Menyimpan Draft..." : "Simpan Semua ke Draft"}
                                </Button>
                            )}
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    )
}
