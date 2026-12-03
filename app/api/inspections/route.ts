import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifySession } from "@/lib/auth"
import { InspectionSchema, PaginationSchema } from "@/lib/validations"
import { getDepoPresetLocationError } from "@/lib/depo-locations"
import { notifyAdmins } from "@/lib/notification-helpers"
import { apiError, apiSuccess } from "@/lib/api-response"
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit"

export async function GET(req: Request) {
    try {
        const session = await verifySession(req)
        if (!session) {
            return apiError("Unauthorized", 401)
        }

        const { searchParams } = new URL(req.url)
        const page = parseInt(searchParams.get("page") || "1")
        const limit = parseInt(searchParams.get("limit") || "20")

        // Filter parameters
        const search = searchParams.get("search") || ""
        const status = searchParams.get("status") || ""
        const commodityType = searchParams.get("commodityType") || ""
        const createdBy = searchParams.get("createdBy") || ""
        const dateFrom = searchParams.get("dateFrom") || ""
        const dateTo = searchParams.get("dateTo") || ""

        // Validate pagination params
        const paginationResult = PaginationSchema.safeParse({ page, limit })
        if (!paginationResult.success) {
            return apiError("Invalid pagination parameters", 400)
        }

        const { page: validPage, limit: validLimit } = paginationResult.data
        const skip = (validPage - 1) * validLimit

        // Build dynamic where clause
        const where: Prisma.InspectionWhereInput = {}

        // Text search on shipper name or container number
        if (search) {
            where.OR = [
                { shipperName: { contains: search, mode: "insensitive" } },
                { containerNumber: { contains: search, mode: "insensitive" } },
            ]
        }

        // Status filter: exclude unsubmitted drafts from normal inspection queries unless explicitly requested
        if (status) {
            where.status = status
        } else {
            where.status = { not: "draft" }
        }

        // Commodity type filter
        if (commodityType) {
            where.commodityType = commodityType
        }

        // Per-account isolation for non-admin users; admins can filter by createdBy
        if (session.role !== "admin") {
            where.createdBy = session.name
        } else if (createdBy) {
            where.createdBy = createdBy
        }

        // Date range filter
        if (dateFrom || dateTo) {
            where.createdAt = {}
            if (dateFrom) {
                where.createdAt.gte = new Date(dateFrom)
            }
            if (dateTo) {
                // Add 1 day to include the end date fully
                const endDate = new Date(dateTo)
                endDate.setDate(endDate.getDate() + 1)
                where.createdAt.lte = endDate
            }
        }

        // Execute count and findMany in parallel via a single database transaction
        const [total, inspections] = await db.$transaction([
            db.inspection.count({ where }),
            db.inspection.findMany({
                where,
                orderBy: {
                    createdAt: "desc",
                },
                skip,
                take: validLimit,
                select: {
                    id: true,
                    shipperName: true,
                    commodityType: true,
                    containerNumber: true,
                    inspectionLocationType: true,
                    inspectionLocationName: true,
                    verificationStage: true,
                    status: true,
                    createdAt: true,
                    location: true,
                    adminNotes: true,
                    createdBy: true,
                    notes: true,
                },
            }),
        ])

        return NextResponse.json({
            data: inspections,
            metadata: {
                total,
                page: validPage,
                limit: validLimit,
                totalPages: Math.ceil(total / validLimit),
            },
        })
    } catch (error) {
        console.error("[INSPECTIONS_GET]", error)
        return apiError("Internal Error", 500)
    }
}

export async function POST(req: Request) {
    try {
        // Rate limiting check
        const rateLimitResponse = checkRateLimit(req, RATE_LIMITS.submission, "inspection-post")
        if (rateLimitResponse) return rateLimitResponse

        const session = await verifySession(req)
        if (!session) {
            return apiError("Unauthorized", 401)
        }

        const body = await req.json()

        // Zod Validation
        const result = InspectionSchema.safeParse(body)
        if (!result.success) {
            return apiError(result.error.errors[0].message, 400)
        }

        const {
            shipperName,
            commodityType,
            containerNumber,
            status,
            inspectionLocationType,
            inspectionLocationName,
            verificationStage,
            photos,
            location,
            notes,
            stackingDescription,
            slicingDescription,
            createdBy,
            createdAt,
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
        const customDate = isPrivileged && createdAt ? new Date(createdAt) : undefined
        const inspectorName = session.role === "admin" && createdBy ? createdBy : session.name || createdBy || "Unknown User"
        const targetStatus =
            status === "draft"
                ? "draft"
                : status === "approved" && session.role === "admin"
                  ? "approved"
                  : "pending"

        const inspection = await db.inspection.create({
            data: {
                shipperName,
                commodityType,
                containerNumber: containerNumber.trim(),
                inspectionLocationType,
                inspectionLocationName,
                verificationStage: verificationStage || "awal",
                notes,
                stackingDescription,
                moistureDescription: slicingDescription, // mapped: frontend uses slicingDescription, DB column is moistureDescription
                status: targetStatus,
                createdBy: inspectorName,
                createdAt: customDate, // if undefined, uses default(now())
                location: location || {},
                photos: {
                    ...photos,
                },
            },
        })

        // Notify admins only when formally submitted (skip for pre-inspection drafts)
        if (targetStatus === "pending") {
            void notifyAdmins(
                "inspection_submitted",
                "Inspeksi Baru",
                `Inspeksi baru dari ${inspectorName} untuk ${shipperName}`,
                inspection.id
            )
        }

        return apiSuccess(inspection, undefined, 201)
    } catch (error) {
        console.error("[INSPECTIONS_POST]", error)
        return apiError("Internal Error", 500)
    }
}
