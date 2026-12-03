import { z } from "zod";

export const SignupSchema = z.object({
    email: z.string().email("Invalid email address"),
    password: z.string().min(6, "Password must be at least 6 characters"),
    name: z.string().min(1, "Name is required"),
    role: z.enum(["admin", "user", "verificator"], {
        errorMap: () => ({ message: "Invalid role. Must be admin, user, or verificator" }),
    }),
});

export const UpdateUserRoleSchema = z.object({
    role: z.enum(["admin", "user", "verificator"], {
        errorMap: () => ({ message: "Peran harus berupa admin, user, atau verificator" }),
    }),
});

export const MANDATORY_SINGLE_PHOTO_KEYS = ["containerNumber", "commodity", "shipper"] as const;
export const MANDATORY_BULK_PHOTO_KEYS = ["commodity", "shipper"] as const;

export const PHOTO_FIELD_LABELS: Record<string, string> = {
    containerNumber: "Foto Container",
    commodity: "Foto Komoditi",
    shipper: "Foto Packing",
    ispm: "Foto Stempel ISPM",
    stacking: "Foto Stacking",
    slicing: "Foto Perforasi",
    additionalPhotos: "Foto Tambahan",
};

export function hasPhotoValue(val: unknown): boolean {
    if (typeof val === "string") return val.trim().length > 0;
    if (Array.isArray(val)) return val.some((item) => typeof item === "string" && item.trim().length > 0);
    return false;
}

export function getMissingPhotoLabels(
    photos: Record<string, unknown> | undefined | null,
    requiredKeys: readonly string[]
): string[] {
    return requiredKeys
        .filter((key) => !hasPhotoValue(photos?.[key]))
        .map((key) => PHOTO_FIELD_LABELS[key] || key);
}

export const PhotoValueSchema = z.union([
    z.string(),
    z.array(z.string()),
    z.null(),
]).optional();

const INVALID_LOCATION_MESSAGE = "Data lokasi tidak valid. Ambil ulang koordinat lalu kirim lagi.";

export const LocationSourceSchema = z.enum(["gps", "manual", "depo_preset"], {
    errorMap: () => ({ message: INVALID_LOCATION_MESSAGE }),
});
export type LocationSource = z.infer<typeof LocationSourceSchema>;

// Address text comes from reverse geocoding; older records may hold null fields.
const AddressTextSchema = z.string({ invalid_type_error: INVALID_LOCATION_MESSAGE }).max(1000, INVALID_LOCATION_MESSAGE).nullish();

const LocationAddressSchema = z.object({
    name: AddressTextSchema,
    street: AddressTextSchema,
    city: AddressTextSchema,
    province: AddressTextSchema,
    postalCode: AddressTextSchema,
    formatted: AddressTextSchema,
});

const CoordinateSchema = (limit: number) =>
    z.number({ required_error: INVALID_LOCATION_MESSAGE, invalid_type_error: INVALID_LOCATION_MESSAGE })
        .finite(INVALID_LOCATION_MESSAGE)
        .min(-limit, INVALID_LOCATION_MESSAGE)
        .max(limit, INVALID_LOCATION_MESSAGE);

const LocationObjectSchema = z.object({
    latitude: CoordinateSchema(90),
    longitude: CoordinateSchema(180),
    timestamp: z.string({ invalid_type_error: INVALID_LOCATION_MESSAGE }).max(100, INVALID_LOCATION_MESSAGE).nullish(),
    address: LocationAddressSchema.nullish(),
    source: LocationSourceSchema.optional(),
    // mapsLink is rendered as an href, so it is rebuilt from the coordinates instead of trusted.
}, { invalid_type_error: INVALID_LOCATION_MESSAGE }).transform((location) => ({
    ...location,
    mapsLink: `https://maps.google.com/?q=${location.latitude},${location.longitude}`,
}));

function isEmptyPlainObject(value: unknown): boolean {
    return typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 0;
}

// Inspections saved without a location are stored as `{}` and edits send that value back.
// Treat it as "location not provided" so the stored value is left as-is.
export const LocationFieldSchema = z.preprocess(
    (value) => (isEmptyPlainObject(value) ? undefined : value),
    LocationObjectSchema.nullable().optional()
);
export type LocationFieldValue = z.infer<typeof LocationFieldSchema>;

export const InspectionSchema = z.object({
    shipperName: z.string().min(1, "Shipper name is required"),
    commodityType: z.string().min(1, "Commodity type is required"),
    containerNumber: z.string().optional().default(""),
    status: z.enum(["draft", "pending", "approved"]).optional().default("pending"),
    inspectionLocationType: z.string().optional(),
    inspectionLocationName: z.string().optional(),
    verificationStage: z.string().optional(),
    notes: z.string().optional(),
    stackingDescription: z.string().optional(),
    slicingDescription: z.string().optional(),
    createdBy: z.string().optional(), // Can be inferred from session, but kept for flexibility if needed
    createdAt: z.string().optional(), // Custom inspection/upload date for verificator/admin
    location: LocationFieldSchema,
    photos: z.record(z.string(), z.any()).optional(), // Loose validation for photos map
}).superRefine((data, ctx) => {
    if (data.status !== "draft" && !data.containerNumber.trim()) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["containerNumber"],
            message: "Container number is required",
        });
    }
    if (data.status !== "draft") {
        const missing = getMissingPhotoLabels(data.photos, MANDATORY_SINGLE_PHOTO_KEYS);
        if (missing.length > 0) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["photos"],
                message: `Foto wajib diisi: ${missing.join(", ")}`,
            });
        }
    }
});

export const InspectionResubmitSchema = z.object({
    shipperName: z.string().min(1, "Shipper name is required").optional(),
    commodityType: z.string().min(1, "Commodity type is required").optional(),
    containerNumber: z.string().optional(),
    status: z.enum(["draft", "pending"]).optional(),
    inspectionLocationType: z.string().optional(),
    inspectionLocationName: z.string().optional(),
    verificationStage: z.string().optional(),
    notes: z.string().optional(),
    stackingDescription: z.string().optional(),
    slicingDescription: z.string().optional(),
    createdAt: z.string().optional(),
    location: LocationFieldSchema,
    photos: z.record(z.string(), PhotoValueSchema).optional(),
});

export const AdminReviewPatchSchema = z.object({
    status: z.enum(["pending", "approved", "needs_correction"]).optional(),
    adminNotes: z.string().nullable().optional(),
    photos: z.record(z.string(), PhotoValueSchema).optional(),
    notes: z.string().nullable().optional(),
    stackingDescription: z.string().nullable().optional(),
    slicingDescription: z.string().nullable().optional(),
    containerNumber: z.string().optional(),
    inspectionLocationType: z.string().optional(),
    inspectionLocationName: z.string().optional(),
    verificationStage: z.string().optional(),
});

export const PaginationSchema = z.object({
    page: z.coerce.number().min(1).default(1),
    limit: z.coerce.number().min(1).max(100).default(20),
});
