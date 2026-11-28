"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import type { User } from "@/lib/auth-context"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { LogOut, Clock, CheckCircle, AlertCircle, Plus, FileText, Loader2, X, BookmarkCheck, Play, Trash2, Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { NotificationBell } from "@/components/notification-bell"
import { ThemeToggle } from "@/components/theme-toggle"
import { InspectionFilters, type FilterState } from "@/components/inspection-filters"
import { useAuth } from "@/lib/auth-context"
import { useRouter } from "next/navigation"
import { InspectionForm } from "@/components/inspection-form"
import { BulkInspectionForm } from "@/components/bulk-inspection-form"
import { VerificationDocument } from "@/components/verification-document"
import { normalizePhotos, type BulkInspectionData, type Inspection, type InspectionData, type InspectionPhotos, type LocationData } from "@/types/inspection"

const MAX_SELECTION = 4

function normalizeInspectionPhotos(photos?: Partial<InspectionPhotos> | null): InspectionPhotos {
  return {
    shipper: photos?.shipper ?? null,
    containerNumber: photos?.containerNumber ?? null,
    commodity: photos?.commodity ?? null,
    ispm: photos?.ispm ?? null,
    stacking: photos?.stacking ?? null,
    slicing: photos?.slicing ?? null,
    additionalPhotos: normalizePhotos(photos?.additionalPhotos),
  }
}

function normalizeLocation(location?: LocationData | null): LocationData | null {
  if (!location || typeof location.latitude !== "number" || typeof location.longitude !== "number") {
    return null
  }
  return location
}

export function VerificatorDashboard({ user }: { user: User }) {
  const [inspections, setInspections] = useState<Inspection[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = sessionStorage.getItem(`inspections_${user.name}`)
        return cached ? JSON.parse(cached) : []
      } catch {
        return []
      }
    }
    return []
  })
  const [drafts, setDrafts] = useState<Inspection[]>([])
  const [draftSearch, setDraftSearch] = useState("")
  const [deletingDraftId, setDeletingDraftId] = useState<number | null>(null)
  const [documentInspections, setDocumentInspections] = useState<Inspection[]>([])
  const [showDocumentPreview, setShowDocumentPreview] = useState(false)
  const [activeTab, setActiveTabState] = useState(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("verificator_active_tab")
      if (saved && ["form", "bulk", "drafts", "history"].includes(saved)) {
        return saved
      }
    }
    return "form"
  })

  const setActiveTab = useCallback((tab: string) => {
    setActiveTabState(tab)
    if (typeof window !== "undefined") {
      localStorage.setItem("verificator_active_tab", tab)
    }
  }, [])

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("verificator_active_tab", activeTab)
    }
  }, [activeTab])
  const [initialFormData, setInitialFormData] = useState<(InspectionData & { id?: number; status?: string }) | undefined>(undefined)
  const [editingInspectionStatus, setEditingInspectionStatus] = useState<"draft" | "needs_correction" | null>(null)
  const [lastSavedInspection, setLastSavedInspection] = useState<Inspection | null>(null)
  const [filters, setFilters] = useState<FilterState>({
    search: "",
    status: "",
    commodityType: "",
    createdBy: "",
    dateFrom: "",
    dateTo: "",
  })

  // Multi-select state for document generation
  const [docSelection, setDocSelection] = useState<Set<number>>(new Set())
  const [isLoadingDoc, setIsLoadingDoc] = useState(false)
  const [editingInspectionId, setEditingInspectionId] = useState<number | null>(null)
  const [loadingEditId, setLoadingEditId] = useState<number | null>(null)
  const canCreateDocument = user.role !== "user"

  const { logout } = useAuth()
  const router = useRouter()
  const lastLoadAtRef = useRef(0)
  const activeTabRef = useRef(activeTab)

  useEffect(() => {
    activeTabRef.current = activeTab
  }, [activeTab])

  const loadInspections = useCallback(async (currentFilters?: FilterState) => {
    lastLoadAtRef.current = Date.now()
    try {
      const f = currentFilters || filters
      const params = new URLSearchParams({ limit: "100", createdBy: user.name })
      if (f.search) params.set("search", f.search)
      if (f.status && f.status !== "all") params.set("status", f.status)
      if (f.commodityType && f.commodityType !== "all") params.set("commodityType", f.commodityType)
      if (f.dateFrom) params.set("dateFrom", f.dateFrom)
      if (f.dateTo) params.set("dateTo", f.dateTo)

      const token = typeof window !== "undefined" ? localStorage.getItem("sessionToken") : null
      const headers: Record<string, string> = {}
      if (token) headers["Authorization"] = `Bearer ${token}`

      const draftParams = new URLSearchParams({ limit: "100", status: "draft", createdBy: user.name })
      const [res, draftsRes] = await Promise.all([
        fetch(`/api/inspections?${params.toString()}`, { credentials: "include", headers }),
        fetch(`/api/inspections?${draftParams.toString()}`, { credentials: "include", headers }),
      ])

      if (res.status === 401 || draftsRes.status === 401) {
        logout()
        router.push("/login")
        return
      }
      const data = await res.json()
      const list = data.data || []
      setInspections(list)
      if (draftsRes.ok) {
        const draftData = await draftsRes.json()
        setDrafts(draftData.data || [])
      }
      if (typeof window !== "undefined") {
        try {
          sessionStorage.setItem(`inspections_${user.name}`, JSON.stringify(list.slice(0, 50)))
        } catch { }
      }
    } catch (error) {
      console.error("Failed to load inspections:", error)
    }
  }, [user.name, logout, router, filters])

  useEffect(() => {
    loadInspections()
    const interval = setInterval(() => loadInspections(), 30000)
    const handleFocus = () => {
      // Skip focus re-fetch while actively filling forms or within 10s cooldown to avoid mobile camera/picker reload pressure
      if (activeTabRef.current !== "history" && activeTabRef.current !== "drafts") return
      if (Date.now() - lastLoadAtRef.current < 10000) return
      loadInspections()
    }
    window.addEventListener("focus", handleFocus)
    return () => {
      clearInterval(interval)
      window.removeEventListener("focus", handleFocus)
    }
  }, [loadInspections])

  const handleFilterChange = useCallback((newFilters: FilterState) => {
    setFilters(newFilters)
    loadInspections(newFilters)
  }, [loadInspections])

  const getAuthHeaders = (): Record<string, string> => {
    const token = typeof window !== "undefined" ? localStorage.getItem("sessionToken") : null
    return token ? { Authorization: `Bearer ${token}` } : {}
  }

  const handleLogout = () => {
    logout()
    router.replace("/login")
  }

  const handleSaveInspection = async (newInspection: InspectionData) => {
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json", ...getAuthHeaders() }

      if (editingInspectionId) {
        const wasDraft = editingInspectionStatus === "draft"
        const res = await fetch(`/api/inspections/${editingInspectionId}`, {
          method: "PATCH",
          credentials: "include",
          headers,
          body: JSON.stringify({
            ...newInspection,
            status: "pending",
          }),
        })

        if (!res.ok) {
          const errData = await res.json().catch(() => null)
          const errorMsg = errData?.error?.message || errData?.message || `Gagal memperbarui inspeksi (Status ${res.status}). Silakan coba lagi.`
          throw new Error(errorMsg)
        }

        const resJson = await res.json()
        const updatedInspection: Inspection = resJson.data || resJson
        if (wasDraft) {
          setDrafts((prev) => prev.filter((d) => d.id !== updatedInspection.id))
          setInspections((prev) => [updatedInspection, ...prev.filter((i) => i.id !== updatedInspection.id)])
          setLastSavedInspection(updatedInspection)
        } else {
          setInspections((prev) => prev.map((i) => (i.id === updatedInspection.id ? updatedInspection : i)))
        }
        setEditingInspectionId(null)
        setEditingInspectionStatus(null)
        setInitialFormData(undefined)
        alert(
          wasDraft
            ? "Draft berhasil dilengkapi dan dikirim ke Admin untuk verifikasi!"
            : "Inspeksi perbaikan berhasil dikirim ulang ke Admin untuk verifikasi!"
        )
      } else {
        // Create new inspection
        const res = await fetch("/api/inspections", {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({
            ...newInspection,
            status: "pending",
            createdBy: user.name,
          }),
        })

        if (!res.ok) {
          const errData = await res.json().catch(() => null)
          const errorMsg = errData?.error?.message || errData?.message || `Gagal menyimpan data (Status ${res.status}). Silakan coba lagi.`
          throw new Error(errorMsg)
        }

        const resJson = await res.json()
        const savedInspection: Inspection = resJson.data || resJson
        setInspections((prev) => [savedInspection, ...prev.filter((i) => i.id !== savedInspection.id)])
        setLastSavedInspection(savedInspection)
        alert("Inspeksi berhasil dikirim ke Admin untuk verifikasi!")
      }
    } catch (error: unknown) {
      console.error("Error saving inspection:", error)
      alert(error instanceof Error ? error.message : "Gagal menyimpan data. Silakan coba lagi.")
      throw error
    }
  }

  const handleSaveDraftInspection = async (draftData: InspectionData) => {
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json", ...getAuthHeaders() }

      if (editingInspectionId && editingInspectionStatus === "draft") {
        const res = await fetch(`/api/inspections/${editingInspectionId}`, {
          method: "PATCH",
          credentials: "include",
          headers,
          body: JSON.stringify({
            ...draftData,
            status: "draft",
          }),
        })
        if (!res.ok) {
          const errData = await res.json().catch(() => null)
          throw new Error(errData?.error?.message || errData?.message || `Gagal memperbarui draft (Status ${res.status}).`)
        }
        const resJson = await res.json()
        const updatedDraft: Inspection = resJson.data || resJson
        setDrafts((prev) => prev.map((d) => (d.id === updatedDraft.id ? updatedDraft : d)))
        setEditingInspectionId(null)
        setEditingInspectionStatus(null)
        setInitialFormData(undefined)
        alert("Perubahan draft berhasil disimpan!")
        setActiveTab("drafts")
      } else {
        const res = await fetch("/api/inspections", {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({
            ...draftData,
            status: "draft",
            createdBy: user.name,
          }),
        })
        if (!res.ok) {
          const errData = await res.json().catch(() => null)
          throw new Error(errData?.error?.message || errData?.message || `Gagal menyimpan draft (Status ${res.status}).`)
        }
        const resJson = await res.json()
        const savedDraft: Inspection = resJson.data || resJson
        setDrafts((prev) => [savedDraft, ...prev.filter((d) => d.id !== savedDraft.id)])
        alert("Draft inspeksi berhasil disimpan ke server!")
        setActiveTab("drafts")
      }
    } catch (error: unknown) {
      console.error("Error saving draft inspection:", error)
      alert(error instanceof Error ? error.message : "Gagal menyimpan draft. Silakan coba lagi.")
      throw error
    }
  }

  const submitBulk = async (bulkData: BulkInspectionData, status: "pending" | "draft") => {
    const headers: Record<string, string> = { "Content-Type": "application/json", ...getAuthHeaders() }
    const res = await fetch("/api/inspections/bulk", {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify({
        ...bulkData,
        status,
        createdBy: user.name,
      }),
    })

    if (!res.ok) {
      const errData = await res.json().catch(() => null)
      const errorMsg = errData?.error?.message || errData?.message || `Gagal menyimpan data (Status ${res.status}). Silakan coba lagi.`
      throw new Error(errorMsg)
    }

    const resJson = await res.json()
    const createdList: Inspection[] = resJson?.data?.inspections || []
    const count: number = resJson?.data?.count || createdList.length
    const createdIds = new Set(createdList.map((i) => i.id))

    if (status === "draft") {
      if (createdList.length > 0) {
        setDrafts((prev) => [...createdList, ...prev.filter((d) => !createdIds.has(d.id))])
      }
      alert(`${count} draft inspeksi berhasil disimpan ke server!`)
      setActiveTab("drafts")
    } else {
      if (createdList.length > 0) {
        setInspections((prev) => [...createdList, ...prev.filter((i) => !createdIds.has(i.id))])
      }
      alert(`${count} inspeksi massal berhasil dikirim ke Admin untuk verifikasi!`)
      setActiveTab("history")
    }
  }

  const handleSaveBulkInspection = async (bulkData: BulkInspectionData) => {
    try {
      await submitBulk(bulkData, "pending")
    } catch (error: unknown) {
      console.error("Error saving bulk inspection:", error)
      alert(error instanceof Error ? error.message : "Gagal menyimpan inspeksi massal. Silakan coba lagi.")
      throw error
    }
  }

  const handleSaveBulkDraft = async (bulkData: BulkInspectionData) => {
    try {
      await submitBulk(bulkData, "draft")
    } catch (error: unknown) {
      console.error("Error saving bulk draft:", error)
      alert(error instanceof Error ? error.message : "Gagal menyimpan draft massal. Silakan coba lagi.")
      throw error
    }
  }

  const handleDeleteDraft = async (id: number) => {
    if (deletingDraftId !== null) return
    if (!confirm("Hapus draft inspeksi ini? Tindakan ini tidak dapat dibatalkan.")) return
    setDeletingDraftId(id)
    try {
      const res = await fetch(`/api/inspections/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: getAuthHeaders(),
      })
      if (!res.ok) {
        const errData = await res.json().catch(() => null)
        throw new Error(errData?.error?.message || "Gagal menghapus draft")
      }
      setDrafts((prev) => prev.filter((d) => d.id !== id))
      if (editingInspectionId === id) {
        setEditingInspectionId(null)
        setEditingInspectionStatus(null)
        setInitialFormData(undefined)
      }
    } catch (error: unknown) {
      console.error("Failed to delete draft:", error)
      alert(error instanceof Error ? error.message : "Gagal menghapus draft.")
    } finally {
      setDeletingDraftId(null)
    }
  }

  const handleSelectInspection = async (data: Partial<Inspection> & InspectionData) => {
    if (data.id) {
      try {
        const res = await fetch(`/api/inspections/${data.id}`, { credentials: "include", headers: getAuthHeaders() })
        if (res.ok) {
          const fullData = await res.json()
          setDocumentInspections([fullData])
          setShowDocumentPreview(true)
          return
        }
      } catch (error) {
        console.error("Failed to fetch full inspection details:", error)
      }
    }

    const tempInspection: Inspection = {
      ...data,
      id: 0,
      createdBy: user.name,
      createdAt: new Date().toISOString(),
      status: "pending",
    }
    setDocumentInspections([tempInspection])
    setShowDocumentPreview(true)
  }

  /** Open single inspection document */
  const handleViewSingle = async (inspection: Inspection) => {
    setIsLoadingDoc(true)
    try {
      const res = await fetch(`/api/inspections/${inspection.id}`, { credentials: "include", headers: getAuthHeaders() })
      if (res.ok) {
        const fullData = await res.json()
        setDocumentInspections([fullData])
      } else {
        setDocumentInspections([inspection])
      }
    } catch {
      setDocumentInspections([inspection])
    } finally {
      setIsLoadingDoc(false)
    }
    setShowDocumentPreview(true)
  }

  /** Open multi-inspection document from checkbox selection */
  const handleBuildDocument = async () => {
    if (docSelection.size === 0) return
    setIsLoadingDoc(true)
    try {
      const fetches = Array.from(docSelection).map(async (id) => {
        const res = await fetch(`/api/inspections/${id}`, { credentials: "include", headers: getAuthHeaders() })
        if (res.ok) return res.json() as Promise<Inspection>
        // Fall back to list data if fetch fails
        return inspections.find((i) => i.id === id) ?? null
      })
      const results = (await Promise.all(fetches)).filter(Boolean) as Inspection[]
      setDocumentInspections(results)
    } catch {
      alert("Gagal memuat data inspeksi.")
      return
    } finally {
      setIsLoadingDoc(false)
    }
    setShowDocumentPreview(true)
  }

  const toggleSelection = (id: number) => {
    setDocSelection((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        if (next.size >= MAX_SELECTION) return prev // cap at 4
        next.add(id)
      }
      return next
    })
  }

  const clearSelection = () => setDocSelection(new Set())

  const openInspectionInForm = async (inspection: Inspection) => {
    if (loadingEditId !== null) return

    setLoadingEditId(inspection.id)
    try {
      // List endpoint excludes photos and wood descriptions; fetch the full record before entering form.
      const res = await fetch(`/api/inspections/${inspection.id}`, {
        credentials: "include",
        headers: getAuthHeaders(),
      })

      if (res.status === 401) {
        logout()
        router.push("/login")
        return
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => null)
        const errorMsg = errData?.error?.message || errData?.message || "Gagal memuat detail dan foto inspeksi. Silakan coba lagi."
        alert(errorMsg)
        return
      }

      const fullInspection: Inspection = await res.json()
      const mode: "draft" | "needs_correction" = fullInspection.status === "draft" ? "draft" : "needs_correction"
      setEditingInspectionId(fullInspection.id)
      setEditingInspectionStatus(mode)
      setInitialFormData({
        id: fullInspection.id,
        status: fullInspection.status,
        shipperName: fullInspection.shipperName,
        commodityType: fullInspection.commodityType,
        containerNumber: fullInspection.containerNumber || "",
        inspectionLocationType: fullInspection.inspectionLocationType || "",
        inspectionLocationName: fullInspection.inspectionLocationName || "",
        verificationStage: fullInspection.verificationStage || "awal",
        notes: fullInspection.notes || "",
        location: normalizeLocation(fullInspection.location),
        photos: normalizeInspectionPhotos(fullInspection.photos),
        stackingDescription: fullInspection.stackingDescription || "",
        slicingDescription: fullInspection.moistureDescription || "",
        // For draft plans, default verification clock to current time at the field instead of when the draft was planned
        createdAt: mode === "draft" ? undefined : fullInspection.createdAt,
      })
      setActiveTab("form")
      window.scrollTo({ top: 0, behavior: "smooth" })
    } catch (error) {
      console.error("Failed to load full inspection:", error)
      alert("Gagal memuat detail dan foto inspeksi. Periksa koneksi Anda lalu coba lagi.")
    } finally {
      setLoadingEditId(null)
    }
  }

  const handleEditResubmit = openInspectionInForm

  const handleDuplicate = async (inspection: Inspection) => {
    const sourceData = inspection

    setEditingInspectionId(null)
    setEditingInspectionStatus(null)
    setInitialFormData({
      shipperName: sourceData.shipperName,
      commodityType: sourceData.commodityType,
      containerNumber: "",
      inspectionLocationType: sourceData.inspectionLocationType || "",
      inspectionLocationName: sourceData.inspectionLocationName || "",
      verificationStage: sourceData.verificationStage || "awal",
      notes: sourceData.notes || "",
      location: sourceData.location,
      photos: {
        shipper: null,
        containerNumber: null,
        commodity: null,
        ispm: null,
        stacking: null,
        slicing: null,
        additionalPhotos: [],
      },
      stackingDescription: sourceData.stackingDescription || "",
      slicingDescription: sourceData.moistureDescription || "",
    })
    setActiveTab("form")
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  const pendingCount = inspections.filter((i) => i.status === "pending").length
  const approvedCount = inspections.filter((i) => i.status === "approved").length
  const correctionCount = inspections.filter((i) => i.status === "needs_correction").length
  const filteredDrafts = drafts.filter((d) => {
    if (!draftSearch.trim()) return true
    const q = draftSearch.toLowerCase()
    return (
      d.shipperName.toLowerCase().includes(q) ||
      (d.containerNumber || "").toLowerCase().includes(q) ||
      d.commodityType.toLowerCase().includes(q) ||
      (d.inspectionLocationName || "").toLowerCase().includes(q)
    )
  })

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "pending":
        return (
          <Badge variant="secondary" className="bg-yellow-100 text-yellow-800">
            <Clock className="h-3 w-3 mr-1" />
            Pending Review
          </Badge>
        )
      case "approved":
        return (
          <Badge variant="secondary" className="bg-green-100 text-green-800">
            <CheckCircle className="h-3 w-3 mr-1" />
            Approved
          </Badge>
        )
      case "needs_correction":
        return (
          <Badge variant="secondary" className="bg-red-100 text-red-800">
            <AlertCircle className="h-3 w-3 mr-1" />
            Needs Correction
          </Badge>
        )
      default:
        return <Badge variant="secondary">Unknown</Badge>
    }
  }

  const getStageBadge = (stage?: string) => {
    if (stage === "akhir") {
      return (
        <Badge variant="outline" className="bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 font-semibold text-xs">
          Verifikasi Akhir
        </Badge>
      )
    }
    return (
      <Badge variant="outline" className="bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/60 dark:text-blue-300 font-semibold text-xs">
        Verifikasi Awal
      </Badge>
    )
  }

  const selectionCount = docSelection.size

  return (
    <div className="min-h-screen bg-background">
      <header className="bg-primary text-primary-foreground sticky top-0 z-10 border-b border-border shadow-xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-3 sm:py-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="flex items-center justify-between sm:block">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold leading-tight">
                {user.role === "user" ? "Dasbor Inspeksi" : "Dasbor Verifikator"}
              </h1>
              <p className="text-xs sm:text-sm opacity-90">Sistem Inspeksi Kontainer</p>
            </div>
            <div className="flex items-center gap-1 sm:hidden">
              <ThemeToggle />
              <NotificationBell />
            </div>
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-primary-foreground/20">
            <div className="hidden sm:flex items-center gap-2">
              <ThemeToggle />
              <NotificationBell />
            </div>
            <div className="flex items-center gap-2">
              {user.avatar && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={user.avatar} alt={user.name} className="w-7 h-7 sm:w-8 sm:h-8 rounded-full border border-white/40" />
              )}
              <div className="text-xs sm:text-sm text-left sm:text-right">
                <p className="font-semibold leading-none">{user.name}</p>
                <p className="text-[10px] sm:text-xs opacity-75 mt-0.5">
                  {user.role === "admin" ? "Admin" : user.role === "verificator" ? "Petugas Verifikasi" : "Pengguna"}
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleLogout}
              className="bg-white text-primary hover:bg-gray-100 border-white text-xs sm:text-sm px-2.5 sm:px-3 h-8 sm:h-9"
            >
              <LogOut className="h-3.5 w-3.5 sm:h-4 sm:w-4 sm:mr-2" />
              <span className="hidden sm:inline">Keluar</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-3 sm:px-4 py-4 sm:py-8">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-4 mb-6 sm:mb-8">
          <Card className="p-2.5 sm:p-4">
            <CardHeader className="p-0 pb-1 sm:pb-2">
              <CardTitle className="text-[11px] sm:text-sm font-medium text-muted-foreground flex items-center gap-1 sm:gap-2 truncate">
                <BookmarkCheck className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-blue-600 shrink-0" />
                <span className="truncate">Draft Rencana</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <p className="text-lg sm:text-3xl font-bold text-blue-600">{drafts.length}</p>
              <p className="text-[10px] sm:text-xs text-muted-foreground mt-0.5 truncate">Siap verifikasi</p>
            </CardContent>
          </Card>

          <Card className="p-2.5 sm:p-4">
            <CardHeader className="p-0 pb-1 sm:pb-2">
              <CardTitle className="text-[11px] sm:text-sm font-medium text-muted-foreground flex items-center gap-1 sm:gap-2 truncate">
                <Clock className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-yellow-600 shrink-0" />
                <span className="truncate">Menunggu</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <p className="text-lg sm:text-3xl font-bold text-yellow-600">{pendingCount}</p>
              <p className="text-[10px] sm:text-xs text-muted-foreground mt-0.5 truncate">Tinjauan admin</p>
            </CardContent>
          </Card>

          <Card className="p-2 sm:p-4">
            <CardHeader className="p-0 pb-1 sm:pb-2">
              <CardTitle className="text-[11px] sm:text-sm font-medium text-muted-foreground flex items-center gap-1 sm:gap-2 truncate">
                <CheckCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-green-600 shrink-0" />
                <span className="truncate">Disetujui</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <p className="text-lg sm:text-3xl font-bold text-green-600">{approvedCount}</p>
              <p className="text-[10px] sm:text-xs text-muted-foreground mt-0.5 truncate">Terverifikasi</p>
            </CardContent>
          </Card>

          <Card className="p-2 sm:p-4">
            <CardHeader className="p-0 pb-1 sm:pb-2">
              <CardTitle className="text-[11px] sm:text-sm font-medium text-muted-foreground flex items-center gap-1 sm:gap-2 truncate">
                <AlertCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-red-600 shrink-0" />
                <span className="truncate">Perlu Perbaikan</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <p className="text-lg sm:text-3xl font-bold text-red-600">{correctionCount}</p>
              <p className="text-[10px] sm:text-xs text-muted-foreground mt-0.5 truncate">Perlu tindakan</p>
            </CardContent>
          </Card>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <div className="overflow-x-auto w-full no-scrollbar pb-1">
            <TabsList className="grid w-full min-w-[380px] grid-cols-4 text-xs sm:text-sm">
              <TabsTrigger value="form" className="px-2">Inspeksi Baru</TabsTrigger>
              <TabsTrigger value="bulk" className="px-2">Massal</TabsTrigger>
              <TabsTrigger value="drafts" className="px-2">
                Draft
                {drafts.length > 0 && (
                  <span className="ml-1.5 bg-blue-600 text-white text-[10px] sm:text-xs rounded-full px-1.5 py-0.2">
                    {drafts.length}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="history" className="px-2">Inspeksiku</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="form" className="mt-8">
            {editingInspectionId && (
              <div
                className={`mb-4 p-4 rounded-lg border flex items-center justify-between gap-3 ${
                  editingInspectionStatus === "draft"
                    ? "bg-blue-500/10 border-blue-500/30"
                    : "bg-amber-500/10 border-amber-500/30"
                }`}
              >
                <div className="flex items-center gap-3">
                  {editingInspectionStatus === "draft" ? (
                    <BookmarkCheck className="h-5 w-5 text-blue-600 shrink-0" />
                  ) : (
                    <AlertCircle className="h-5 w-5 text-amber-600 shrink-0" />
                  )}
                  <div>
                    <h4
                      className={`font-semibold text-sm ${
                        editingInspectionStatus === "draft"
                          ? "text-blue-900 dark:text-blue-200"
                          : "text-amber-900 dark:text-amber-200"
                      }`}
                    >
                      {editingInspectionStatus === "draft"
                        ? `Melanjutkan Draft Inspeksi #${editingInspectionId}`
                        : `Modus Edit & Kirim Ulang Inspeksi #${editingInspectionId}`}
                    </h4>
                    <p
                      className={`text-xs ${
                        editingInspectionStatus === "draft"
                          ? "text-blue-700 dark:text-blue-300"
                          : "text-amber-700 dark:text-amber-300"
                      }`}
                    >
                      {editingInspectionStatus === "draft"
                        ? "Lengkapi nomor kontainer (jika belum ada), foto, dan koordinat GPS lalu kirim ke Admin."
                        : "Perbaiki data atau foto sesuai masukan Admin, lalu tekan simpan untuk mengirim ulang ke Admin untuk re-verifikasi."}
                    </p>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className={`text-xs shrink-0 ${
                    editingInspectionStatus === "draft"
                      ? "text-blue-800 dark:text-blue-300 hover:bg-blue-500/20"
                      : "text-amber-800 dark:text-amber-300 hover:bg-amber-500/20"
                  }`}
                  onClick={() => {
                    setEditingInspectionId(null)
                    setEditingInspectionStatus(null)
                    setInitialFormData(undefined)
                  }}
                >
                  Batal
                </Button>
              </div>
            )}
            <InspectionForm
              onSave={handleSaveInspection}
              onSaveDraft={handleSaveDraftInspection}
              onSelect={handleSelectInspection}
              initialData={initialFormData}
            />

            {lastSavedInspection && (
              <Card className="mt-6 border-dashed border-2 bg-muted/30">
                <CardContent className="pt-6 text-center">
                  <p className="text-sm text-muted-foreground mb-4">
                    Baru saja menyimpan inspeksi untuk <strong>{lastSavedInspection.shipperName}</strong>.
                    <br />
                    Ingin menambahkan kontainer lain untuk shipper ini?
                  </p>
                  <Button
                    onClick={() => handleDuplicate(lastSavedInspection)}
                    variant="outline"
                    className="gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    Tambah Kontainer Lain (Shipper Sama)
                  </Button>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="bulk" className="mt-8">
            <BulkInspectionForm onSave={handleSaveBulkInspection} onSaveDraft={handleSaveBulkDraft} />
          </TabsContent>

          <TabsContent value="drafts" className="mt-8">
            <Card>
              <CardHeader>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <BookmarkCheck className="h-5 w-5 text-blue-600" />
                      Draft Inspeksi Saya
                    </CardTitle>
                    <CardDescription>
                      Daftar rencana inspeksi yang Anda simpan sebelum ke lapangan ({drafts.length} draft)
                    </CardDescription>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditingInspectionId(null)
                      setEditingInspectionStatus(null)
                      setInitialFormData(undefined)
                      setActiveTab("form")
                    }}
                    className="gap-1.5 self-start sm:self-auto"
                  >
                    <Plus className="h-4 w-4" />
                    Buat Draft Baru
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {drafts.length > 0 && (
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Cari shipper, nomor kontainer, komoditi, atau lokasi..."
                      value={draftSearch}
                      onChange={(e) => setDraftSearch(e.target.value)}
                      className="pl-9"
                    />
                  </div>
                )}

                {filteredDrafts.length === 0 ? (
                  <div className="text-center py-10 space-y-2">
                    <BookmarkCheck className="h-10 w-10 text-muted-foreground/50 mx-auto" />
                    <p className="text-sm font-medium text-foreground">
                      {drafts.length === 0 ? "Belum ada draft inspeksi" : "Tidak ada draft yang cocok"}
                    </p>
                    <p className="text-xs text-muted-foreground max-w-md mx-auto">
                      Siapkan data inspeksi terlebih dahulu lewat tab Inspeksi Baru atau Massal lalu tekan Simpan ke Draft agar lebih cepat di lapangan.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredDrafts.map((draft) => (
                      <Card key={draft.id} className="border-blue-200 dark:border-blue-900/60 bg-blue-50/20 dark:bg-blue-950/10">
                        <CardContent className="p-3 sm:p-4">
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-start justify-between gap-3">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1 flex-wrap">
                                <h3 className="font-semibold text-base sm:text-lg">{draft.shipperName}</h3>
                                <Badge variant="secondary" className="bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200">
                                  <BookmarkCheck className="h-3 w-3 mr-1" />
                                  Draft
                                </Badge>
                                {getStageBadge(draft.verificationStage)}
                              </div>
                              <p className="text-xs sm:text-sm text-muted-foreground">
                                No. <span className="font-medium text-foreground">{draft.containerNumber || "Belum diisi"}</span> · {draft.commodityType}
                                {draft.inspectionLocationName
                                  ? ` · ${draft.inspectionLocationType === "depo" ? "Depo" : "Pabrik"} (${draft.inspectionLocationName})`
                                  : ""}
                                {" · "}Dibuat {new Date(draft.createdAt).toLocaleString("id-ID")}
                              </p>
                              {draft.notes && (
                                <p className="text-xs bg-muted/70 p-2 rounded mt-2 text-muted-foreground">
                                  Catatan: {draft.notes}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-border justify-end w-full sm:w-auto">
                              <Button
                                size="sm"
                                disabled={loadingEditId !== null}
                                onClick={() => openInspectionInForm(draft)}
                                className="gap-1.5 text-xs sm:text-sm flex-1 sm:flex-initial"
                              >
                                {loadingEditId === draft.id ? (
                                  <>
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    Memuat...
                                  </>
                                ) : (
                                  <>
                                    <Play className="h-3.5 w-3.5" />
                                    Lanjutkan Verifikasi
                                  </>
                                )}
                              </Button>
                              <Button
                                variant="destructive"
                                size="sm"
                                disabled={deletingDraftId === draft.id}
                                onClick={() => handleDeleteDraft(draft.id)}
                                title="Hapus draft ini"
                                className="text-xs sm:text-sm"
                              >
                                {deletingDraftId === draft.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5" />
                                )}
                              </Button>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="history" className="mt-8">
            <Card>
              <CardHeader>
                <div className="flex items-start justify-between flex-wrap gap-2">
                  <div>
                    <CardTitle>Inspeksiku</CardTitle>
                    <CardDescription>Inspeksi yang Anda kirim dan status tinjauannya</CardDescription>
                  </div>
                  {/* Selection hint */}
                  {canCreateDocument && (
                    <p className="text-xs text-muted-foreground self-end">
                      Centang hingga {MAX_SELECTION} inspeksi lalu tekan <strong>Buat Dokumen</strong>
                    </p>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                <InspectionFilters
                  onFilterChange={handleFilterChange}
                  showCreatedByFilter={false}
                />
                {inspections.length === 0 ? (
                  <p className="text-center text-muted-foreground py-8">Belum ada inspeksi</p>
                ) : (
                  <div className="space-y-3">
                    {inspections.map((inspection) => {
                      const isSelected = docSelection.has(inspection.id)
                      const isAtLimit = selectionCount >= MAX_SELECTION && !isSelected

                      return (
                        <Card
                          key={inspection.id}
                          className={`transition-colors ${isSelected
                              ? "border-primary bg-primary/5"
                              : inspection.status === "needs_correction"
                                ? "border-red-300 dark:border-red-800 bg-red-50/20"
                                : ""
                            }`}
                        >
                          <CardContent className="p-3 sm:p-4">
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-start justify-between gap-3">
                              <div className="flex items-start gap-2.5 flex-1 min-w-0">
                                {/* Checkbox */}
                                {canCreateDocument && (
                                  <div className="mt-1 shrink-0">
                                    <Checkbox
                                      id={`sel-${inspection.id}`}
                                      checked={isSelected}
                                      disabled={isAtLimit}
                                      onCheckedChange={() => toggleSelection(inspection.id)}
                                      title={isAtLimit ? `Maksimal ${MAX_SELECTION} inspeksi` : ""}
                                      className="border-2 border-blue-400 data-[state=checked]:border-blue-600"
                                    />
                                  </div>
                                )}

                                {/* Content */}
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                                    <h3 className="font-semibold text-base sm:text-lg">{inspection.shipperName}</h3>
                                    {getStatusBadge(inspection.status)}
                                    {getStageBadge(inspection.verificationStage)}
                                  </div>
                                  <p className="text-xs sm:text-sm text-muted-foreground">
                                    <span className="font-semibold text-foreground">{inspection.verificationStage === "akhir" ? "Verifikasi Akhir" : "Verifikasi Awal"}</span> · No. {inspection.containerNumber || "-"} · {inspection.commodityType}
                                    {inspection.inspectionLocationName ? ` · ${inspection.inspectionLocationType === "depo" ? "Depo" : "Pabrik"} (${inspection.inspectionLocationName})` : ""} ·{" "}
                                    {new Date(inspection.createdAt).toLocaleString("id-ID")}
                                  </p>
                                  {inspection.adminNotes && (
                                    <div
                                      className={`mt-2 p-2.5 rounded-md text-xs sm:text-sm ${inspection.status === "needs_correction"
                                          ? "bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-900 dark:text-red-200"
                                          : "bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800 text-green-900 dark:text-green-200"
                                        }`}
                                    >
                                      <span className="font-semibold">
                                        {inspection.status === "needs_correction" ? "⚠️ Masukan Admin: " : "Catatan Admin: "}
                                      </span>
                                      {inspection.adminNotes}
                                    </div>
                                  )}
                                </div>
                              </div>

                              {/* Actions */}
                              <div className="flex items-center gap-1.5 pt-2 sm:pt-0 border-t sm:border-t-0 border-border justify-end w-full sm:w-auto flex-wrap sm:flex-nowrap">
                                {inspection.status === "needs_correction" && (
                                  <Button
                                    size="sm"
                                    className="bg-amber-600 hover:bg-amber-700 text-white gap-1 text-xs sm:text-sm"
                                    disabled={loadingEditId !== null}
                                    onClick={() => handleEditResubmit(inspection)}
                                  >
                                    {loadingEditId === inspection.id ? (
                                      <>
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        Memuat...
                                      </>
                                    ) : (
                                      <>
                                        <AlertCircle className="h-3.5 w-3.5" />
                                        Edit & Kirim Ulang
                                      </>
                                    )}
                                  </Button>
                                )}
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={isLoadingDoc}
                                  onClick={() => handleViewSingle(inspection)}
                                  className="text-xs sm:text-sm"
                                >
                                  Lihat
                                </Button>
                                <Button
                                  variant="outline"
                                  size="icon"
                                  className="w-8 h-8"
                                  title="Tambah kontainer untuk shipper ini"
                                  onClick={() => handleDuplicate(inspection)}
                                >
                                  <Plus className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      )
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Floating selection action bar */}
        {!showDocumentPreview && canCreateDocument && selectionCount > 0 && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50">
            <div className="flex items-center gap-3 bg-primary text-primary-foreground rounded-full px-5 py-3 shadow-2xl">
              <span className="text-sm font-medium">
                {selectionCount} / {MAX_SELECTION} dipilih
              </span>
              <div className="w-px h-4 bg-primary-foreground/30" />
              <Button
                size="sm"
                variant="secondary"
                className="rounded-full h-8 gap-1.5"
                disabled={isLoadingDoc}
                onClick={handleBuildDocument}
              >
                {isLoadingDoc ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                Buat Dokumen
              </Button>
              <button
                onClick={clearSelection}
                className="ml-1 text-primary-foreground/70 hover:text-primary-foreground transition-colors"
                title="Batal pilih semua"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        <Dialog open={showDocumentPreview} onOpenChange={setShowDocumentPreview}>
          <DialogContent
            showCloseButton={false}
            className="flex flex-col gap-0 overflow-hidden p-0 max-w-[96vw] sm:max-w-[920px] w-full max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-3.5rem)] sm:max-h-[90dvh]"
          >
            <div className="shrink-0 flex items-start justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4 border-b border-border bg-background">
              <DialogHeader className="text-left gap-1">
                <DialogTitle className="text-base sm:text-lg">Pratinjau Dokumen</DialogTitle>
                <DialogDescription className="text-xs sm:text-sm">
                  {documentInspections.length > 1
                    ? `Dokumen verifikasi untuk ${documentInspections.length} kontainer`
                    : "Tinjau dan cetak dokumen verifikasi."}
                </DialogDescription>
              </DialogHeader>
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="shrink-0 size-10 sm:size-9 rounded-full"
                  aria-label="Tutup pratinjau dokumen"
                >
                  <X className="h-5 w-5 sm:h-4 sm:w-4" />
                </Button>
              </DialogClose>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-6">
              {documentInspections.length > 0 && (
                <VerificationDocument inspections={documentInspections} />
              )}
            </div>
          </DialogContent>
        </Dialog>
      </main>
    </div>
  )
}
