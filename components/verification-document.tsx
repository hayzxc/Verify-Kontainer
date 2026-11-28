"use client"

import { useState, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import {
  Download,
  Printer,
  Loader2,
  Smartphone,
  FileText,
  MapPin,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  Clock,
} from "lucide-react"
import type { Inspection } from "@/types/inspection"
import { StaticMap } from "@/components/static-map"
import { cn } from "@/lib/utils"

function sanitizeFilenamePart(value: string): string {
  return value
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
}

function buildVerificationDocumentBaseName(items: Inspection[], dateStr: string): string {
  if (items.length === 0) {
    return `Verifikasi-${dateStr}`
  }

  const stages = new Set(
    items.map((item) => (item.verificationStage === "akhir" ? "akhir" : "awal"))
  )
  const stageLabel =
    stages.size === 1
      ? stages.has("akhir")
        ? "Verifikasi Akhir"
        : "Verifikasi Awal"
      : "Verifikasi Awal-Akhir"

  const shippers = Array.from(
    new Set(items.map((item) => sanitizeFilenamePart(item.shipperName)).filter(Boolean))
  )
  const shipperPart =
    shippers.length === 1
      ? shippers[0]
      : shippers.length > 1
        ? `${shippers[0]} dkk`
        : "Tanpa Shipper"

  return `${stageLabel} - ${shipperPart} - ${dateStr}`
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

export function VerificationDocument({ inspections }: { inspections: Inspection[] }) {
  const a4DocumentRef = useRef<HTMLDivElement>(null)
  const exportContainerRef = useRef<HTMLDivElement>(null)
  const [viewMode, setViewMode] = useState<"mobile" | "a4">("mobile")
  const [isGenerating, setIsGenerating] = useState(false)
  const [generatingProgress, setGeneratingProgress] = useState("")
  const [isEnriching, setIsEnriching] = useState(false)
  const [inspectionsWithAddress, setInspectionsWithAddress] = useState<Inspection[]>(inspections)

  // Auto-detect view mode on mount: mobile view by default on small screens
  useEffect(() => {
    if (typeof window !== "undefined") {
      if (window.innerWidth >= 1024) {
        setViewMode("a4")
      } else {
        setViewMode("mobile")
      }
    }
  }, [])

  const fetchAddress = async (lat: number, lng: number) => {
    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
        {
          headers: {
            "User-Agent": "ContainerInspectionApp/1.0",
          },
        }
      )
      const data = await response.json()
      if (data && data.address) {
        return {
          name: data.name || data.display_name.split(",")[0],
          street: data.address.road || data.address.pedestrian,
          city: data.address.city || data.address.town || data.address.village || data.address.county,
          province: data.address.state || data.address.region,
          postalCode: data.address.postcode,
          formatted: data.display_name,
        }
      }
    } catch (error) {
      console.error("Error fetching address:", error)
    }
    return undefined
  }

  useEffect(() => {
    const enrichInspections = async () => {
      setIsEnriching(true)
      try {
        const token = typeof window !== "undefined" ? localStorage.getItem("sessionToken") : null
        const authHeaders: Record<string, string> = {}
        if (token) authHeaders["Authorization"] = `Bearer ${token}`

        const updatedInspections = await Promise.all(
          inspections.map(async (inspection) => {
            let currentInspection = { ...inspection }

            // 1. Fetch full details if photos are missing (list API excludes photos)
            if (!currentInspection.photos) {
              try {
                const res = await fetch(`/api/inspections/${inspection.id}`, {
                  credentials: "include",
                  headers: authHeaders,
                })
                if (res.ok) {
                  const fullData = await res.json()
                  currentInspection = { ...currentInspection, ...fullData }
                }
              } catch (e) {
                console.error(`Failed to fetch full details for inspection ${inspection.id}:`, e)
              }
            }

            // 2. Fetch address from OSM if missing
            if (
              currentInspection.location &&
              (!currentInspection.location.address || !currentInspection.location.address.street)
            ) {
              if (currentInspection.location.latitude && currentInspection.location.longitude) {
                const address = await fetchAddress(
                  currentInspection.location.latitude,
                  currentInspection.location.longitude
                )
                if (address) {
                  currentInspection = {
                    ...currentInspection,
                    location: {
                      ...currentInspection.location!,
                      address,
                    },
                  }
                }
              }
            }
            return currentInspection
          })
        )
        setInspectionsWithAddress(updatedInspections)
      } finally {
        setIsEnriching(false)
      }
    }

    if (inspections.length > 0) {
      enrichInspections()
    } else {
      setInspectionsWithAddress([])
    }
  }, [inspections])

  const handlePrintPDF = async () => {
    setIsGenerating(true)
    setGeneratingProgress("Menyiapkan dokumen...")

    try {
      const container = exportContainerRef.current
      if (!container) {
        throw new Error("Elemen dokumen untuk ekspor PDF tidak ditemukan.")
      }

      // 1. Wait for all static maps to finish generating
      setGeneratingProgress("Menyiapkan peta lokasi...")
      const mapWaitStart = Date.now()
      while (
        container.querySelector('[data-static-map="loading"]') &&
        Date.now() - mapWaitStart < 8000
      ) {
        await new Promise((resolve) => setTimeout(resolve, 150))
      }

      // 2. Wait for all images in export container to load & decode
      setGeneratingProgress("Memuat foto...")
      const images = Array.from(container.querySelectorAll("img"))
      await Promise.all(
        images.map((img) => {
          if (img.complete && img.naturalWidth > 0) {
            if ("decode" in img) {
              return (img as HTMLImageElement).decode().catch(() => true)
            }
            return Promise.resolve(true)
          }
          return new Promise((resolve) => {
            const timer = setTimeout(() => resolve(true), 12000)
            const finish = async () => {
              clearTimeout(timer)
              if ("decode" in img) {
                try {
                  await (img as HTMLImageElement).decode()
                } catch {
                  // ignore decode failure
                }
              }
              resolve(true)
            }
            img.onload = finish
            img.onerror = () => {
              clearTimeout(timer)
              resolve(true)
            }
          })
        })
      )

      if (typeof document !== "undefined" && document.fonts?.ready) {
        await document.fonts.ready
      }

      await new Promise((resolve) => setTimeout(resolve, 150))

      // 3. Dynamically import html2canvas-pro and jsPDF
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import("html2canvas-pro"),
        import("jspdf"),
      ])

      const dateStr = new Date().toISOString().split("T")[0]
      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
      })

      const pageWidthMm = 210
      const pageHeightMm = 297
      const marginMm = 6
      const contentWidthMm = pageWidthMm - marginMm * 2 // 198mm
      const maxContentHeightMm = pageHeightMm - marginMm * 2 // 285mm

      const pageElements = Array.from(
        container.querySelectorAll<HTMLElement>(".pdf-export-page")
      )

      if (pageElements.length === 0) {
        throw new Error("Tidak ada data inspeksi yang dapat dicetak.")
      }

      for (let i = 0; i < pageElements.length; i++) {
        setGeneratingProgress(`Membuat halaman ${i + 1} dari ${pageElements.length}...`)
        if (i > 0) {
          pdf.addPage("a4", "portrait")
        }

        const pageEl = pageElements[i]
        const pageElHeight = pageEl.offsetHeight || 1123

        const canvas = await html2canvas(pageEl, {
          scale: 2,
          useCORS: true,
          allowTaint: false,
          backgroundColor: "#ffffff",
          logging: false,
          width: 794,
          height: pageElHeight,
          windowWidth: 794,
          windowHeight: Math.max(1123, pageElHeight),
          scrollX: 0,
          scrollY: 0,
          onclone: (clonedDoc) => {
            const exportContainer = clonedDoc.getElementById("pdf-export-container")
            if (exportContainer) {
              exportContainer.style.opacity = "1"
              exportContainer.style.zIndex = "1"
              exportContainer.style.position = "static"
              exportContainer.style.left = "0px"
              exportContainer.style.top = "0px"
            }
          },
        })

        const imgData = canvas.toDataURL("image/jpeg", 0.96)
        const renderedHeightMm = (canvas.height / canvas.width) * contentWidthMm
        let finalWidthMm = contentWidthMm
        let finalHeightMm = renderedHeightMm
        let offsetXMm = marginMm

        if (renderedHeightMm > maxContentHeightMm) {
          finalHeightMm = maxContentHeightMm
          finalWidthMm = (canvas.width / canvas.height) * finalHeightMm
          offsetXMm = (pageWidthMm - finalWidthMm) / 2
        }

        pdf.addImage(
          imgData,
          "JPEG",
          offsetXMm,
          marginMm,
          finalWidthMm,
          finalHeightMm,
          undefined,
          "FAST"
        )
      }

      setGeneratingProgress("Mengunduh file PDF...")
      const baseName = buildVerificationDocumentBaseName(inspectionsWithAddress, dateStr)
      const filename = `${baseName}.pdf`
      pdf.save(filename)
    } catch (error) {
      console.error("Error generating PDF:", error)
      const shouldFallback = confirm(
        "Gagal mengunduh file PDF secara langsung. Apakah Anda ingin membuka jendela cetak untuk menyimpan sebagai PDF?"
      )
      if (shouldFallback) {
        handlePrint()
      }
    } finally {
      setIsGenerating(false)
      setGeneratingProgress("")
    }
  }

  const handlePrint = async () => {
    const element = exportContainerRef.current || a4DocumentRef.current
    if (!element) return

    const printWindow = window.open("", "_blank")
    if (!printWindow) return

    const dateStr = new Date().toISOString().split("T")[0]
    const documentTitle = escapeHtmlText(
      buildVerificationDocumentBaseName(inspectionsWithAddress, dateStr)
    )

    printWindow.document.write(`
      <html>
        <head>
          <title>${documentTitle}</title>
          <style>
            * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; box-sizing: border-box; }
            @page { size: A4 portrait; margin: 6mm; }
            body { font-family: Arial, Helvetica, sans-serif; margin: 0; padding: 0; color: #000; background: #fff; }
            .pdf-export-page { width: 100% !important; max-width: 794px; margin: 0 auto; page-break-after: always; break-after: page; }
            .pdf-export-page:last-child { page-break-after: avoid; break-after: auto; }
            table { width: 100%; border-collapse: collapse; font-size: 10px; table-layout: fixed; border: 2px solid #000; }
            th { background-color: #d1d5db; color: #000000; border: 2px solid #000000; padding: 5px 6px; font-weight: 800; text-align: center; font-size: 11px; }
            td { border: 2px solid #000000; padding: 6px 8px; vertical-align: top; word-break: break-word; }
            img { max-width: 100%; object-fit: cover; display: block; }
          </style>
        </head>
        <body>
          ${element.innerHTML}
        </body>
      </html>
    `)
    printWindow.document.close()

    const images = Array.from(printWindow.document.querySelectorAll("img"))
    if (images.length === 0) {
      printWindow.focus()
      printWindow.print()
      return
    }

    let loadedCount = 0
    const tryPrint = () => {
      loadedCount++
      if (loadedCount >= images.length) {
        printWindow.focus()
        printWindow.print()
      }
    }

    images.forEach((img) => {
      if (img.complete) {
        tryPrint()
      } else {
        img.addEventListener("load", tryPrint)
        img.addEventListener("error", tryPrint)
      }
    })
  }

  const getPhotoUrls = (val: unknown): string[] => {
    if (!val) return []
    if (Array.isArray(val)) {
      return val.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    }
    if (typeof val === "string" && val.trim().length > 0) {
      return [val]
    }
    return []
  }

  const getCategoryConfigs = (inspection: Inspection) => [
    {
      type: "containerNumber",
      label: "Foto Container",
      photos: getPhotoUrls(inspection.photos?.containerNumber),
      info: `Nomor kontainer beserta komoditas (pintu kiri dibuka agar terlihat komoditasnya)\n\nShipper: ${inspection.shipperName}\nNo. Container: ${inspection.containerNumber || "-"}\nKomoditi: ${inspection.commodityType}`,
    },
    {
      type: "commodity",
      label: "Foto Komoditi",
      photos: getPhotoUrls(inspection.photos?.commodity),
      info: `Foto komoditas (${inspection.commodityType}) dalam kontainer\n\nShipper: ${inspection.shipperName}\nNo. Container: ${inspection.containerNumber || "-"}`,
    },
    {
      type: "shipper",
      label: "Foto Packing Tag",
      photos: getPhotoUrls(inspection.photos?.shipper),
      info: `Foto packing tag & bukti pengirim (${inspection.shipperName})`,
    },
    {
      type: "ispm",
      label: "Foto Stempel ISPM",
      photos: getPhotoUrls(inspection.photos?.ispm),
      info: "Stempel ISPM 15 pada kemasan kayu / palet perlakuan",
    },
    {
      type: "stacking",
      label: "Foto Stacking",
      photos: getPhotoUrls(inspection.photos?.stacking),
      info: inspection.stackingDescription || "Kondisi penataan dan penyusunan barang (stacking) dalam kontainer",
    },
    {
      type: "perforasi",
      label: "Foto Perforasi / Monitoring",
      photos: getPhotoUrls(inspection.photos?.slicing),
      info: inspection.moistureDescription || "Peralatan monitoring memperlihatkan alat, kipas dan selang monitoring",
    },
    {
      type: "additionalPhotos",
      label: "Foto Tambahan",
      photos: getPhotoUrls(inspection.photos?.additionalPhotos),
      info: "Foto dokumentasi bukti tambahan pemeriksaan kontainer",
    },
  ]

  const getPhotoRows = (inspection: Inspection) => {
    const configs = getCategoryConfigs(inspection)
    return configs.flatMap((cat) => {
      if (cat.photos.length === 0) return []
      return cat.photos.map((src, idx) => ({
        type: cat.type,
        label: cat.photos.length > 1 ? `${cat.label} (Foto ${idx + 1}/${cat.photos.length})` : cat.label,
        src,
        info: cat.info,
      }))
    })
  }

  const isBusy = isEnriching || isGenerating

  // Pre-calculate cleanly paginated chunks (4 rows per page) for high-quality, zero-cut PDF generation
  const pagesData = inspectionsWithAddress.flatMap((inspection, insIdx) => {
    const photoRows = getPhotoRows(inspection)
    if (photoRows.length === 0) {
      return [{
        inspection,
        insIdx,
        rows: [] as ReturnType<typeof getPhotoRows>,
        pageIdxInInspection: 0,
        totalInspectionPages: 1,
      }]
    }
    const chunkCount = Math.ceil(photoRows.length / 4)
    return Array.from({ length: chunkCount }, (_, chunkIdx) => ({
      inspection,
      insIdx,
      rows: photoRows.slice(chunkIdx * 4, chunkIdx * 4 + 4),
      pageIdxInInspection: chunkIdx,
      totalInspectionPages: chunkCount,
    }))
  })
  const totalExportPages = pagesData.length

  return (
    <div className="space-y-3 sm:space-y-4 w-full">
      {/* Top Action Bar with View Toggle & Print/Export Buttons */}
      <div className="flex flex-col sm:flex-row gap-2.5 justify-between items-stretch sm:items-center bg-muted/40 p-2 sm:p-2.5 rounded-lg border border-border/60">
        <div className="grid grid-cols-2 sm:flex sm:items-center gap-1 bg-background p-1 rounded-md border shadow-xs text-xs w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setViewMode("mobile")}
            className={cn(
              "px-3 py-1.5 rounded font-bold transition-all flex items-center justify-center gap-1.5 text-xs",
              viewMode === "mobile"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Tampilan Mobile</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("a4")}
            className={cn(
              "px-3 py-1.5 rounded font-bold transition-all flex items-center justify-center gap-1.5 text-xs",
              viewMode === "a4"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Format Lembar A4</span>
          </button>
        </div>

        <div className="w-full sm:w-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          {isEnriching && (
            <div className="text-[11px] text-muted-foreground flex items-center justify-center sm:justify-start gap-1 py-0.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Memuat data...</span>
            </div>
          )}
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
            <Button
              onClick={handlePrint}
              variant="outline"
              size="sm"
              disabled={isBusy}
              className="h-9 sm:h-8 text-xs font-semibold flex items-center justify-center gap-1.5 w-full sm:w-auto"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span>Cetak</span>
            </Button>
            <Button
              onClick={handlePrintPDF}
              size="sm"
              disabled={isBusy}
              className="h-9 sm:h-8 text-xs font-semibold bg-primary text-primary-foreground flex items-center justify-center gap-1.5 w-full sm:w-auto min-w-[110px]"
            >
              {isGenerating ? (
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin shrink-0" />
              ) : (
                <Download className="w-3.5 h-3.5 mr-1.5 shrink-0" />
              )}
              <span className="truncate">
                {isGenerating ? (generatingProgress || "Membuat PDF...") : "Unduh PDF"}
              </span>
            </Button>
          </div>
        </div>
      </div>

      {viewMode === "a4" && (
        <div className="text-[11px] sm:text-xs text-blue-900 bg-blue-50 border border-blue-200 rounded-md p-2.5 flex items-center gap-2">
          <span className="text-base">💡</span>
          <span>
            <strong>Mode Dokumen A4:</strong> Format resmi lembar cetak potret. Pada layar ponsel, geser ke samping (swipe horizontal) untuk memeriksa seluruh kolom.
          </span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 1. MOBILE RESPONSIVE VIEW (Perfect Fit for all smartphones & tablets)     */}
      {/* ========================================================================= */}
      <div className={cn("w-full space-y-4", viewMode === "mobile" ? "block" : "hidden")}>
        <div className="bg-white text-black p-3 sm:p-4 rounded-lg border-2 border-black shadow-xs">
          <div className="text-center pb-2.5 border-b-2 border-black mb-4">
            <h1 className="text-base sm:text-lg font-black uppercase tracking-wider m-0 text-black">
              Dokumen Verifikasi
            </h1>
            <p className="text-[11px] text-gray-600 font-medium mt-0.5">
              Pratinjau Hasil Pemeriksaan Lapangan
            </p>
          </div>

          {inspectionsWithAddress.map((inspection, insIdx) => {
            const lat = inspection.location?.latitude
            const lng = inspection.location?.longitude
            const photoRows = getPhotoRows(inspection)

            return (
              <div
                key={inspection.id || insIdx}
                className="mb-6 border-2 border-black rounded-lg overflow-hidden bg-white shadow-xs"
              >
                {/* DISTINCT CONTAINER HEADER BANNER */}
                <div className="bg-gray-900 text-white p-3 sm:p-3.5 border-b-2 border-black space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-xs sm:text-sm text-yellow-400 font-mono tracking-wide uppercase">
                        KONTAINER #{insIdx + 1}: {inspection.containerNumber || "TANPA NOMOR"}
                      </span>
                      {inspection.verificationStage === "akhir" ? (
                        <span className="px-2 py-0.5 text-[10px] font-black uppercase rounded bg-emerald-600 text-white border border-emerald-400 tracking-wider">
                          VERIFIKASI AKHIR
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 text-[10px] font-black uppercase rounded bg-blue-600 text-white border border-blue-400 tracking-wider">
                          VERIFIKASI AWAL
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-xs text-gray-200 flex flex-wrap gap-x-2 gap-y-1 pt-1.5 border-t border-gray-800">
                    <span>Shipper: <strong className="text-white">{inspection.shipperName}</strong></span>
                    <span>•</span>
                    <span>Komoditi: <strong className="text-white capitalize">{inspection.commodityType}</strong></span>
                    {inspection.inspectionLocationName && (
                      <>
                        <span>•</span>
                        <span>Lokasi: <strong className="text-yellow-300">{inspection.inspectionLocationType === 'depo' ? 'Depo' : 'Pabrik'} - {inspection.inspectionLocationName}</strong></span>
                      </>
                    )}
                  </div>
                </div>

                {/* CONTENT CARDS */}
                <div className="p-2.5 sm:p-3 space-y-4 bg-muted/10">
                  {photoRows.length === 0 ? (
                    <div className="bg-white p-4 rounded-md border border-gray-300 text-center space-y-3">
                      <p className="text-gray-400 italic text-xs">Tidak Ada Bukti Foto</p>
                      <div className="text-left bg-gray-50 p-2.5 rounded text-xs space-y-1 border border-gray-200">
                        <p className="font-bold">{inspection.shipperName}</p>
                        <p className="text-gray-600">No. Container: {inspection.containerNumber || "-"}</p>
                        <p className="text-gray-600">Komoditi: {inspection.commodityType}</p>
                      </div>
                    </div>
                  ) : (
                    photoRows.map((row, rIdx) => (
                      <div
                        key={`${insIdx}-${rIdx}`}
                        className="bg-white border-2 border-black rounded-lg overflow-hidden shadow-xs"
                      >
                        {/* Section Header */}
                        <div className="bg-gray-100 px-3 py-2 border-b-2 border-black flex items-center justify-between">
                          <span className="font-extrabold text-xs uppercase text-black flex items-center gap-1.5">
                            📷 {row.label}
                          </span>
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-black text-white">
                            {row.type}
                          </span>
                        </div>

                        <div className="p-3 space-y-3">
                          {/* 1. PHOTO */}
                          <div>
                            <div className="w-full bg-white rounded-md border border-gray-300 py-2 px-3 flex items-center justify-center">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={row.src}
                                alt={row.label}
                                crossOrigin="anonymous"
                                className="h-[260px] sm:h-[300px] w-auto min-w-[150px] max-w-[225px] object-cover border border-black/80 shadow-xs cursor-pointer hover:opacity-95 transition-opacity block mx-auto"
                                onClick={() => window.open(row.src, "_blank")}
                                title="Klik untuk membuka foto ukuran penuh"
                              />
                            </div>
                            <p className="text-[10px] text-muted-foreground text-center mt-1">
                              Ketuk foto untuk melihat resolusi penuh ↗
                            </p>
                          </div>

                          {/* 2. INFORMATION */}
                          <div className="bg-gray-50 p-3 rounded-md border border-gray-200 space-y-2">
                            <span className="text-[10px] font-black uppercase text-gray-500 tracking-wider block">
                              📋 Informasi & Spesifikasi
                            </span>
                            <p className="font-bold text-xs sm:text-sm text-black whitespace-pre-wrap leading-relaxed">
                              {row.info}
                            </p>

                            {inspection.notes && (
                              <div className="mt-2 pt-2 border-t border-gray-200">
                                <span className="font-bold text-[10px] uppercase text-amber-700 block">Catatan Khusus:</span>
                                <p className="text-xs text-gray-800 whitespace-pre-wrap mt-0.5">{inspection.notes}</p>
                              </div>
                            )}

                            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-gray-200">
                              <div className="bg-white p-2 rounded border border-gray-200">
                                <span className="font-bold text-[10px] uppercase text-gray-500 block mb-1">Tahap</span>
                                <span className={`inline-block px-2 py-0.5 text-[10px] font-black uppercase rounded ${
                                  inspection.verificationStage === "akhir"
                                    ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                    : "bg-blue-100 text-blue-800 border border-blue-300"
                                }`}>
                                  {inspection.verificationStage === "akhir" ? "Verifikasi Akhir" : "Verifikasi Awal"}
                                </span>
                              </div>
                              <div className="bg-white p-2 rounded border border-gray-200">
                                <span className="font-bold text-[10px] uppercase text-gray-500 block mb-1">Status</span>
                                {inspection.status === "approved" ? (
                                  <span className="text-[11px] font-bold text-green-700 flex items-center gap-1">
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Disetujui
                                  </span>
                                ) : inspection.status === "needs_correction" ? (
                                  <span className="text-[11px] font-bold text-red-700 flex items-center gap-1">
                                    <AlertTriangle className="w-3.5 h-3.5" /> Perbaikan
                                  </span>
                                ) : (
                                  <span className="text-[11px] font-bold text-amber-700 flex items-center gap-1">
                                    <Clock className="w-3.5 h-3.5" /> Menunggu
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* 3. LOCATION & MAP */}
                          <div className="bg-gray-50 p-3 rounded-md border border-gray-200 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-black uppercase text-gray-500 tracking-wider flex items-center gap-1">
                                <MapPin className="w-3 h-3 text-red-600" /> Lokasi Pemeriksaan (GPS)
                              </span>
                              {lat && lng && (
                                <a
                                  href={`https://www.google.com/maps?q=${lat},${lng}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-[10px] font-bold text-blue-600 hover:underline flex items-center gap-0.5"
                                >
                                  Buka Google Maps <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              )}
                            </div>

                            {lat && lng ? (
                              <div className="space-y-2">
                                <div className="w-full h-44 rounded-md overflow-hidden border-2 border-black">
                                  <StaticMap
                                    lat={lat}
                                    lng={lng}
                                    className="w-full h-full object-cover"
                                  />
                                </div>
                                <div className="bg-white p-2.5 rounded border border-gray-300 text-xs space-y-0.5">
                                  <p className="font-bold text-black leading-snug">
                                    📍 {inspection.location?.address?.street || inspection.location?.address?.name || "Lokasi Inspeksi"}
                                  </p>
                                  <p className="text-gray-600 text-[11px]">
                                    {inspection.location?.address?.city || ""}, {inspection.location?.address?.province || ""}
                                  </p>
                                  <p className="font-mono text-blue-700 font-semibold text-[11px]">
                                    GPS: {lat?.toFixed(6)}, {lng?.toFixed(6)}
                                  </p>
                                </div>
                              </div>
                            ) : (
                              <div className="py-6 text-center text-gray-400 italic text-xs bg-white rounded border">
                                Lokasi GPS Tidak Tersedia
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )
          })}

          <div className="text-[11px] text-gray-600 border-t-2 border-black pt-2.5 text-center font-medium">
            <p>Dokumen Resmi Hasil Verifikasi · Generated: {new Date().toLocaleString("id-ID")}</p>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. OFFICIAL A4 PRINT DOCUMENT (Horizontal Scroll on Mobile, Full on PC)   */}
      {/* ========================================================================= */}
      <div className={cn("w-full overflow-x-auto pb-4 pt-1", viewMode === "a4" ? "block" : "hidden")}>
        <div className="min-w-[640px] max-w-[794px] mx-auto space-y-6">
          <div ref={a4DocumentRef} className="space-y-6">
            {pagesData.map((page, pageIdx) => {
              const lat = page.inspection.location?.latitude
              const lng = page.inspection.location?.longitude

              return (
                <div
                  key={`a4-page-${pageIdx}`}
                  className="bg-white text-black p-4 sm:p-5 w-full border-2 border-black rounded-sm shadow-md page-break-after-always"
                  style={{ backgroundColor: "#ffffff", color: "#000000" }}
                >
                  {/* DISTINCT HEADER TITLE */}
                  <div className="text-center pb-1.5 border-b-2 border-black mb-3">
                    <h1 className="text-lg sm:text-xl font-black uppercase tracking-wider m-0 text-black">
                      Dokumen Verifikasi
                    </h1>
                  </div>

                  {/* DISTINCT CONTAINER HEADER BANNER */}
                  <div className="bg-gray-900 text-white px-3 sm:px-4 py-2 flex items-center justify-between border-2 border-black border-b-0">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-xs sm:text-sm text-yellow-400 font-mono tracking-wide uppercase">
                          KONTAINER #{page.insIdx + 1}: {page.inspection.containerNumber || "TANPA NOMOR"}
                        </span>
                        {page.inspection.verificationStage === "akhir" ? (
                          <span className="px-2 py-0.5 text-[10px] font-black uppercase rounded bg-emerald-600 text-white border border-emerald-400 tracking-wider">
                            VERIFIKASI AKHIR
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 text-[10px] font-black uppercase rounded bg-blue-600 text-white border border-blue-400 tracking-wider">
                            VERIFIKASI AWAL
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-gray-200 mt-0.5 block">
                        • Shipper: <strong className="text-white">{page.inspection.shipperName}</strong> • Komoditi: <strong className="text-white capitalize">{page.inspection.commodityType}</strong>
                        {page.inspection.inspectionLocationName && (
                          <> • Lokasi: <strong className="text-yellow-300">{page.inspection.inspectionLocationType === 'depo' ? 'Depo' : 'Pabrik'} - {page.inspection.inspectionLocationName}</strong></>
                        )}
                      </span>
                    </div>
                  </div>

                  {/* 4-ROW A4 TABLE */}
                  <table className="w-full text-xs border-collapse table-fixed border-2 border-black" style={{ width: "100%", tableLayout: "fixed" }}>
                    <colgroup>
                      <col style={{ width: "34%" }} />
                      <col style={{ width: "36%" }} />
                      <col style={{ width: "30%" }} />
                    </colgroup>
                    <thead>
                      <tr className="bg-gray-300 text-black border-b-2 border-black">
                        <th className="border-2 border-black p-1.5 text-center font-extrabold text-xs w-[34%]" style={{ width: "34%", boxSizing: "border-box" }}>
                          Photos
                        </th>
                        <th className="border-2 border-black p-1.5 text-center font-extrabold text-xs w-[36%]" style={{ width: "36%", boxSizing: "border-box" }}>
                          Information
                        </th>
                        <th className="border-2 border-black p-1.5 text-center font-extrabold text-xs w-[30%]" style={{ width: "30%", boxSizing: "border-box" }}>
                          Location
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.rows.length === 0 ? (
                        <tr className="border-b-2 border-black">
                          <td className="border-2 border-black p-4 text-center align-middle text-gray-400 italic" style={{ width: "34%", boxSizing: "border-box" }}>
                            Tidak Ada Bukti Foto
                          </td>
                          <td className="border-2 border-black p-3 align-top" style={{ width: "36%", boxSizing: "border-box" }}>
                            <div className="flex items-center justify-between mb-1">
                              <p className="font-bold text-xs text-black">{page.inspection.shipperName}</p>
                              <span className={`px-2 py-0.5 text-[9px] font-extrabold uppercase rounded ${
                                page.inspection.verificationStage === "akhir"
                                  ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                  : "bg-blue-100 text-blue-800 border border-blue-300"
                              }`}>
                                {page.inspection.verificationStage === "akhir" ? "Verifikasi Akhir" : "Verifikasi Awal"}
                              </span>
                            </div>
                            <p className="text-[11px] text-gray-700">No. Container: {page.inspection.containerNumber || "-"}</p>
                            <p className="text-[11px] text-gray-700">Komoditi: {page.inspection.commodityType}</p>
                          </td>
                          <td className="border-2 border-black p-3 align-top text-center" style={{ width: "30%", boxSizing: "border-box" }}>
                            {lat && lng ? (
                              <div>
                                <p className="font-bold text-[11px]">{lat.toFixed(6)}, {lng.toFixed(6)}</p>
                                <p className="text-[11px] text-gray-700">{page.inspection.location?.address?.city || ""}</p>
                              </div>
                            ) : (
                              <span className="text-gray-400 italic text-[11px]">Lokasi Tidak Tersedia</span>
                            )}
                          </td>
                        </tr>
                      ) : (
                        page.rows.map((row, rIdx) => (
                          <tr key={`a4-row-${pageIdx}-${rIdx}`} className="border-b-2 border-black page-break-inside-avoid photo-row">
                            {/* PHOTOS COLUMN (LEFT - Portrait Rectangular Layout) */}
                            <td className="border-2 border-black p-1.5 align-middle text-center bg-white" style={{ width: "34%", boxSizing: "border-box" }}>
                              <div className="flex flex-col items-center justify-center w-full">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={row.src}
                                  alt={row.label}
                                  crossOrigin="anonymous"
                                  loading="eager"
                                  className="h-48 w-auto min-w-[108px] max-w-[150px] object-cover border border-black/80 block bg-white shadow-xs cursor-pointer hover:opacity-95 transition-opacity mx-auto"
                                  onClick={() => window.open(row.src, "_blank")}
                                  title="Klik untuk membuka foto ukuran/resolusi penuh"
                                />
                                <span className="block text-[9px] font-bold text-black uppercase mt-1 leading-tight">
                                  {row.label}
                                </span>
                              </div>
                            </td>

                            {/* INFORMATION COLUMN (MIDDLE) */}
                            <td className="border-2 border-black p-2 align-top" style={{ width: "36%", boxSizing: "border-box", wordBreak: "break-word" }}>
                              <p className="font-bold text-[11px] text-black leading-snug whitespace-pre-wrap">
                                {row.info}
                              </p>
                              {page.inspection.notes && (
                                <div className="mt-1.5 pt-1.5 border-t border-gray-300 text-[10px] text-gray-800">
                                  <span className="font-bold block text-[9px] uppercase text-gray-600">Catatan Khusus:</span>
                                  <p className="whitespace-pre-wrap">{page.inspection.notes}</p>
                                </div>
                              )}
                              <div className="mt-1.5 pt-1.5 border-t border-gray-300 text-[10px] space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <span className="font-bold text-[9px] uppercase text-gray-600">Tahap Verifikasi:</span>
                                  <span className={`px-1.5 py-0.5 text-[9px] font-black uppercase rounded ${
                                    page.inspection.verificationStage === "akhir"
                                      ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                      : "bg-blue-100 text-blue-800 border border-blue-300"
                                  }`}>
                                    {page.inspection.verificationStage === "akhir" ? "Verifikasi Akhir" : "Verifikasi Awal"}
                                  </span>
                                </div>
                                <div>
                                  <span className="font-bold block text-[9px] uppercase text-gray-600">Hasil Verifikasi:</span>
                                  {page.inspection.status === "approved" ? (
                                    <span className="font-bold text-green-700">✓ Disetujui (Terverifikasi)</span>
                                  ) : page.inspection.status === "needs_correction" ? (
                                    <span className="font-bold text-red-700">⚠️ Minta Perbaikan</span>
                                  ) : (
                                    <span className="font-bold text-yellow-700">🕒 Menunggu Tinjauan</span>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* LOCATION COLUMN (RIGHT WITH MAP IMAGE) */}
                            <td className="border-2 border-black p-1.5 align-top text-center bg-gray-50/50" style={{ width: "30%", boxSizing: "border-box", wordBreak: "break-word" }}>
                              {lat && lng ? (
                                <div className="space-y-1">
                                  <StaticMap
                                    lat={lat}
                                    lng={lng}
                                    className="w-full h-[130px] object-cover border border-black block rounded-xs bg-gray-200"
                                  />
                                  <div className="text-left text-[9px] font-sans bg-white p-1.5 border border-black rounded-xs space-y-0.5">
                                    <p className="font-bold text-black leading-tight line-clamp-1">
                                      📍 {page.inspection.location?.address?.street || page.inspection.location?.address?.name || "Lokasi Inspeksi"}
                                    </p>
                                    <p className="text-gray-700 line-clamp-1">
                                      {page.inspection.location?.address?.city || ""}, {page.inspection.location?.address?.province || ""}
                                    </p>
                                    <p className="font-mono text-blue-700 font-semibold">
                                      {lat?.toFixed(6)}, {lng?.toFixed(6)}
                                    </p>
                                  </div>
                                </div>
                              ) : (
                                <div className="py-6 text-center text-gray-400 italic text-[11px]">
                                  Lokasi Tidak Tersedia
                                </div>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>

                  {/* PAGE FOOTER */}
                  <div className="flex justify-between items-center border-t-2 border-black pt-1.5 mt-2 text-[10px] text-gray-600 font-medium">
                    <span>Dokumen Resmi Hasil Verifikasi · Generated: {new Date().toLocaleString("id-ID")}</span>
                    <span className="font-bold text-black">Halaman {pageIdx + 1} dari {totalExportPages}</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* 3. DEDICATED OFF-SCREEN PDF EXPORT CONTAINER (Fixed 794px A4 Portrait, 4 Rows Per Page) */}
      {/* ========================================================================= */}
      <div
        ref={exportContainerRef}
        id="pdf-export-container"
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: "794px",
          zIndex: -9999,
          opacity: 0,
          pointerEvents: "none",
          backgroundColor: "#ffffff",
          color: "#000000",
        }}
        aria-hidden="true"
      >
        {pagesData.map((page, pageIdx) => {
          return (
            <div
              key={`export-page-${pageIdx}`}
              className="pdf-export-page"
              style={{
                width: "794px",
                boxSizing: "border-box",
                backgroundColor: "#ffffff",
                color: "#000000",
                padding: "12px 16px",
                fontFamily: "Arial, Helvetica, sans-serif",
                letterSpacing: "0.15px",
                fontKerning: "none",
                fontVariantLigatures: "none",
                position: "relative",
              }}
            >
              {/* Header */}
              <div style={{ textAlign: "center", borderBottom: "2px solid #000000", paddingBottom: "4px", marginBottom: "6px", boxSizing: "border-box" }}>
                <h1 style={{ fontSize: "17px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "1px", margin: 0, color: "#000000" }}>
                  Dokumen Verifikasi
                </h1>
              </div>

              {/* Container Banner */}
              <div style={{ backgroundColor: "#111827", color: "#ffffff", padding: "6px 12px", border: "2px solid #000000", borderBottom: "none", display: "flex", justifyContent: "space-between", alignItems: "center", boxSizing: "border-box" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                    <span style={{ fontWeight: 700, fontSize: "12px", color: "#facc15", fontFamily: "'Courier New', Courier, monospace", letterSpacing: "0.5px", textTransform: "uppercase" }}>
                      KONTAINER #{page.insIdx + 1}: {page.inspection.containerNumber || "TANPA NOMOR"}
                    </span>
                    {page.inspection.verificationStage === "akhir" ? (
                      <span style={{ padding: "2px 6px", fontSize: "9px", fontWeight: 700, textTransform: "uppercase", borderRadius: "3px", backgroundColor: "#059669", color: "#ffffff", border: "1px solid #34d399", letterSpacing: "0.4px" }}>
                        VERIFIKASI AKHIR
                      </span>
                    ) : (
                      <span style={{ padding: "2px 6px", fontSize: "9px", fontWeight: 700, textTransform: "uppercase", borderRadius: "3px", backgroundColor: "#2563eb", color: "#ffffff", border: "1px solid #60a5fa", letterSpacing: "0.4px" }}>
                        VERIFIKASI AWAL
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: "10px", color: "#e5e7eb", marginTop: "2px" }}>
                    <span>• Shipper: <strong style={{ color: "#ffffff" }}>{page.inspection.shipperName}</strong></span>
                    <span style={{ margin: "0 6px" }}>•</span>
                    <span>Komoditi: <strong style={{ color: "#ffffff", textTransform: "capitalize" }}>{page.inspection.commodityType}</strong></span>
                    {page.inspection.inspectionLocationName && (
                      <>
                        <span style={{ margin: "0 6px" }}>•</span>
                        <span>Lokasi: <strong style={{ color: "#fde047" }}>{page.inspection.inspectionLocationType === "depo" ? "Depo" : "Pabrik"} - {page.inspection.inspectionLocationName}</strong></span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Table */}
              <table style={{ width: "100%", fontSize: "10px", borderCollapse: "collapse", tableLayout: "fixed", border: "2px solid #000000", boxSizing: "border-box" }}>
                <colgroup>
                  <col style={{ width: "34%" }} />
                  <col style={{ width: "36%" }} />
                  <col style={{ width: "30%" }} />
                </colgroup>
                <thead>
                  <tr style={{ backgroundColor: "#d1d5db", color: "#000000", borderBottom: "2px solid #000000" }}>
                    <th style={{ border: "2px solid #000000", padding: "4px 6px", textAlign: "center", fontWeight: 700, fontSize: "11px", width: "34%", boxSizing: "border-box" }}>Photos</th>
                    <th style={{ border: "2px solid #000000", padding: "4px 6px", textAlign: "center", fontWeight: 700, fontSize: "11px", width: "36%", boxSizing: "border-box" }}>Information</th>
                    <th style={{ border: "2px solid #000000", padding: "4px 6px", textAlign: "center", fontWeight: 700, fontSize: "11px", width: "30%", boxSizing: "border-box" }}>Location</th>
                  </tr>
                </thead>
                <tbody>
                  {page.rows.length === 0 ? (
                    <tr style={{ borderBottom: "2px solid #000000" }}>
                      <td style={{ border: "2px solid #000000", padding: "16px", textAlign: "center", color: "#9ca3af", fontStyle: "italic", width: "34%", boxSizing: "border-box" }}>Tidak Ada Bukti Foto</td>
                      <td style={{ border: "2px solid #000000", padding: "8px", verticalAlign: "top", width: "36%", boxSizing: "border-box" }}>
                        <p style={{ fontWeight: 700, fontSize: "11px", margin: "0 0 4px 0", color: "#000000" }}>{page.inspection.shipperName}</p>
                        <p style={{ margin: "0 0 3px 0", color: "#374151" }}>Tahap: {page.inspection.verificationStage === "akhir" ? "Verifikasi Akhir" : "Verifikasi Awal"}</p>
                        <p style={{ margin: "0 0 3px 0", color: "#374151" }}>No. Container: {page.inspection.containerNumber || "-"}</p>
                        <p style={{ margin: "0 0 3px 0", color: "#374151" }}>Komoditi: {page.inspection.commodityType}</p>
                      </td>
                      <td style={{ border: "2px solid #000000", padding: "8px", textAlign: "center", verticalAlign: "top", width: "30%", boxSizing: "border-box" }}>
                        <span style={{ color: "#9ca3af", fontStyle: "italic" }}>Lokasi Tidak Tersedia</span>
                      </td>
                    </tr>
                  ) : (
                    page.rows.map((row, rIdx) => {
                      const lat = page.inspection.location?.latitude
                      const lng = page.inspection.location?.longitude
                      return (
                        <tr key={`prow-${rIdx}`} style={{ borderBottom: "2px solid #000000" }}>
                          {/* Photo Cell (Portrait Rectangular Layout fitted for 4 rows per A4 page) */}
                          <td style={{ border: "2px solid #000000", padding: "6px 8px", verticalAlign: "middle", textAlign: "center", backgroundColor: "#ffffff", width: "34%", boxSizing: "border-box" }}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={row.src}
                              alt={row.label}
                              crossOrigin="anonymous"
                              loading="eager"
                              style={{ height: "192px", width: "auto", minWidth: "108px", maxWidth: "150px", objectFit: "cover", display: "block", margin: "0 auto", border: "1px solid #1f2937", backgroundColor: "#ffffff" }}
                            />
                            <span style={{ display: "block", fontSize: "9px", fontWeight: 700, color: "#000000", textTransform: "uppercase", marginTop: "4px", lineHeight: "1.2" }}>
                              {row.label}
                            </span>
                          </td>

                          {/* Information Cell */}
                          <td style={{ border: "2px solid #000000", padding: "6px 8px", verticalAlign: "top", wordBreak: "break-word", width: "36%", boxSizing: "border-box" }}>
                            <p style={{ fontWeight: 700, fontSize: "10px", color: "#000000", lineHeight: 1.35, margin: "0 0 4px 0", whiteSpace: "pre-wrap" }}>
                              {row.info}
                            </p>
                            {page.inspection.notes && (
                              <div style={{ marginTop: "4px", paddingTop: "4px", borderTop: "1px solid #d1d5db", fontSize: "9px", color: "#1f2937" }}>
                                <span style={{ fontWeight: 700, display: "block", fontSize: "9px", textTransform: "uppercase", color: "#4b5563" }}>Catatan Khusus:</span>
                                <p style={{ margin: "1px 0 0 0", whiteSpace: "pre-wrap" }}>{page.inspection.notes}</p>
                              </div>
                            )}
                            <div style={{ marginTop: "4px", paddingTop: "4px", borderTop: "1px solid #d1d5db", fontSize: "9px" }}>
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "3px" }}>
                                <span style={{ fontWeight: 700, fontSize: "9px", textTransform: "uppercase", color: "#4b5563" }}>Tahap Verifikasi:</span>
                                <span style={{ padding: "1px 5px", fontSize: "8px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.3px", borderRadius: "3px", backgroundColor: page.inspection.verificationStage === "akhir" ? "#d1fae5" : "#dbeafe", color: page.inspection.verificationStage === "akhir" ? "#065f46" : "#1e40af", border: page.inspection.verificationStage === "akhir" ? "1px solid #6ee7b7" : "1px solid #93c5fd" }}>
                                  {page.inspection.verificationStage === "akhir" ? "Verifikasi Akhir" : "Verifikasi Awal"}
                                </span>
                              </div>
                              <div>
                                <span style={{ fontWeight: 700, fontSize: "9px", textTransform: "uppercase", color: "#4b5563", display: "block" }}>Hasil Verifikasi:</span>
                                {page.inspection.status === "approved" ? (
                                  <span style={{ fontWeight: 700, color: "#15803d" }}>✓ Disetujui (Terverifikasi)</span>
                                ) : page.inspection.status === "needs_correction" ? (
                                  <span style={{ fontWeight: 700, color: "#b91c1c" }}>⚠️ Minta Perbaikan</span>
                                ) : (
                                  <span style={{ fontWeight: 700, color: "#b45309" }}>🕒 Menunggu Tinjauan</span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Location Cell */}
                          <td style={{ border: "2px solid #000000", padding: "6px", verticalAlign: "top", textAlign: "center", backgroundColor: "#f9fafb", wordBreak: "break-word", width: "30%", boxSizing: "border-box" }}>
                            {lat && lng ? (
                              <div>
                                <StaticMap
                                  lat={lat}
                                  lng={lng}
                                  className="w-full"
                                  style={{ width: "100%", height: "130px", objectFit: "cover", display: "block", border: "1.5px solid #000000", borderRadius: "2px" }}
                                />
                                <div style={{ textAlign: "left", fontSize: "9px", backgroundColor: "#ffffff", padding: "4px 6px", border: "1px solid #000000", borderRadius: "2px", marginTop: "4px", lineHeight: 1.25 }}>
                                  <p style={{ fontWeight: 700, color: "#000000", margin: "0 0 1px 0" }}>
                                    📍 {page.inspection.location?.address?.street || page.inspection.location?.address?.name || "Lokasi Inspeksi"}
                                  </p>
                                  <p style={{ color: "#374151", margin: "0 0 1px 0" }}>
                                    {page.inspection.location?.address?.city || ""}, {page.inspection.location?.address?.province || ""}
                                  </p>
                                  <p style={{ fontFamily: "'Courier New', Courier, monospace", color: "#1d4ed8", fontWeight: 700, margin: 0 }}>
                                    {lat.toFixed(6)}, {lng.toFixed(6)}
                                  </p>
                                </div>
                              </div>
                            ) : (
                              <div style={{ padding: "20px 6px", textAlign: "center", color: "#9ca3af", fontStyle: "italic", fontSize: "10px" }}>
                                Lokasi Tidak Tersedia
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>

              {/* Footer */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "2px solid #000000", paddingTop: "5px", marginTop: "6px", fontSize: "10px", color: "#4b5563", fontWeight: 500, boxSizing: "border-box" }}>
                <span>Dokumen Resmi Hasil Verifikasi · Generated: {new Date().toLocaleString("id-ID")}</span>
                <span style={{ fontWeight: 700, color: "#000000" }}>Halaman {pageIdx + 1} dari {totalExportPages}</span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
