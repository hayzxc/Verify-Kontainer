import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifySession } from "@/lib/auth"
import { notifyAdmins } from "@/lib/notification-helpers"
import { apiError, apiSuccess } from "@/lib/api-response"
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit"
import { getMissingPhotoLabels, LocationFieldSchema, MANDATORY_BULK_PHOTO_KEYS } from "@/lib/validations"
import { getDepoPresetLocationError } from "@/lib/depo-locations"
import { z } from "zod"

const BulkInspectionSchema = z.object({
    shipperName: z.string().min(1, "Shipper name is required"),
    commodityType: z.string().min(1, "Commodity type is required"),
    containerNumbers: z.array(z.string().min(1)).min(1, "At least one container number is required"),
    status: z.enum(["draft", "pending"]).optional().default("pending"),
    inspectionLocationType: z.string().optional(),
    inspectionLocationName: z.string().optional(),
    notes: z.string().optional(),
    stackingDescription: z.string().optional(),
    slicingDescription: z.string().optional(),
    createdBy: z.string().optional(),
    createdAt: z.string().optional(),
    verificationStage: z.string().optional(),
    location: LocationFieldSchema,
    photos: z.record(z.string(), z.any()).optional(),
}).superRefine((data, ctx) => {
    if (data.status !== "draft") {
        const missing = getMissingPhotoLabels(data.photos, MANDATORY_BULK_PHOTO_KEYS)
        if (missing.length > 0) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["photos"],
                message: `Foto wajib diisi: ${missing.join(", ")}`,
            })
        }
    }
})

export async function POST(req: Request) {
    try {
        // Rate limiting check
        const rateLimitResponse = checkRateLimit(req, RATE_LIMITS.submission, "inspection-bulk-post")
        if (rateLimitResponse) return rateLimitResponse

        const session = await verifySession(req)
        if (!session) {
            return apiError("Unauthorized", 401)
        }

        const body = await req.json()

        const result = BulkInspectionSchema.safeParse(body)
        if (!result.success) {
            return apiError(result.error.errors[0].message, 400)
        }

        const {
            shipperName,
            commodityType,
            containerNumbers,
            status,
            inspectionLocationType,
            inspectionLocationName,
            photos,
            location,
            notes,
            stackingDescription,
            slicingDescription,
            createdBy,
            createdAt,
            verificationStage,
        } = result.data

        const presetError = getDepoPresetLocationError({
            role: session.role,
            location,
            locationType: inspectionLocationType,
            locationName: inspectionLocationName,
        })
        if (presetError) {
            return apiError(presetError.message, presetError.status)
        }

        const isPrivileged = session.role === "verificator" || session.role === "admin"
        let customDate: Date | undefined
        if (isPrivileged && createdAt) {
            const parsedDate = new Date(createdAt)
            if (!isNaN(parsedDate.getTime())) {
                customDate = parsedDate
            }
        }

        const inspectorName = session.role === "admin" && createdBy ? createdBy : session.name || createdBy || "Unknown User"
        const targetStatus = status === "draft" ? "draft" : "pending"

        // Use $transaction with individual creates to get IDs for notifications
        const inspections = await db.$transaction(
            containerNumbers.map((num: string) =>
                db.inspection.create({
                    data: {
                        shipperName,
                        commodityType,
                        containerNumber: num,
                        inspectionLocationType: inspectionLocationType || null,
                        inspectionLocationName: inspectionLocationName || null,
                        verificationStage: verificationStage || "awal",
                        notes,
                        stackingDescription,
                        moistureDescription: slicingDescription,
                        status: targetStatus,
                        createdBy: inspectorName,
                        createdAt: customDate,
                        location: location || {},
                        photos: {
                            ...photos,
                            containerNumber: null,
                        },
                    },
                    select: {
                        id: true,
                        containerNumber: true,
                        inspectionLocationType: true,
                        inspectionLocationName: true,
                        verificationStage: true,
                        status: true,
                        shipperName: true,
                        commodityType: true,
                        notes: true,
                        location: true,
                        createdBy: true,
                        createdAt: true,
                    },
                })
            )
        )

        // Notify admins only for submitted inspections (skip notifications for drafts)
        if (targetStatus === "pending") {
            void Promise.allSettled(
                inspections.map((insp) =>
                    notifyAdmins(
                        "inspection_submitted",
                        "Inspeksi Baru (Bulk)",
                        `Inspeksi baru dari ${inspectorName} untuk ${shipperName} — ${insp.containerNumber}`,
                        insp.id
                    )
                )
            )
        }

        return apiSuccess({ count: inspections.length, inspections }, undefined, 201)
    } catch (error) {
        console.error("[INSPECTIONS_BULK_POST]", error)
        return apiError("Internal Error", 500)
    }
}
