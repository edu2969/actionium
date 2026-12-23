import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { holdingAccess } from "@/lib/holdingAccess";
import Client from "@/models/client";
import Equipment from "@/models/equipment";
import { effectiveEquipmentStatus, equipmentToday } from "@/lib/equipmentStatus";

const statusGroup = (status) => { const value = String(status).toUpperCase(); return value === "VENCIDO" ? "ARRENDADO" : value; };
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function GET(req) {
    try {
        const access = await holdingAccess();
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
        const params = new URL(req.url).searchParams;
        const paginated = params.has("limit");
        const limit = Math.min(Math.max(parseInt(params.get("limit") ?? "", 10) || 10, 1), 50);
        const skip = Math.max(parseInt(params.get("skip") ?? "", 10) || 0, 0);
        const terms = (params.get("q") ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 8);
        const query = {
            ownerIds: { $in: access.enterpriseIds },
            ...(paginated && terms.length ? {
                $and: terms.map((term) => {
                    const regex = new RegExp(escapeRegex(term), "i");
                    return { $or: [{ brand: regex }, { model: regex }, { serialNumber: regex }] };
                }),
            } : {}),
        };
        const today = equipmentToday();
        let equipment, hasMore = false, counts;
        if (paginated) {
            const light = await Equipment.find(query, { status: 1, calibrationExpiresAt: 1, renterId: 1, expiryIndicator: 1, rentedWithoutClient: 1 })
                .sort({ brand: 1, model: 1, _id: 1 }).lean();
            const groups = light.map((item) => ({ _id: item._id, group: statusGroup(effectiveEquipmentStatus(item, today)) }));
            counts = {};
            for (const { group } of groups) counts[group] = (counts[group] ?? 0) + 1;
            const wanted = (params.get("statuses") ?? "").split(",").map((value) => value.trim().toUpperCase()).filter(Boolean);
            const matching = groups.filter(({ group }) => !wanted.length || wanted.includes(group));
            const pageIds = matching.slice(skip, skip + limit).map((item) => item._id);
            hasMore = matching.length > skip + limit;
            const docs = pageIds.length ? await Equipment.find({ _id: { $in: pageIds } }).lean() : [];
            const byId = new Map(docs.map((doc) => [String(doc._id), doc]));
            equipment = pageIds.map((id) => byId.get(String(id))).filter(Boolean);
        } else {
            equipment = await Equipment.find(query).sort({ brand: 1, model: 1, _id: 1 }).lean();
        }
        const owners = await Client.find({ _id: { $in: access.enterpriseIds } }, { name: 1 }).sort({ name: 1 }).lean();        const renterIds = equipment.map((item) => item.renterId).filter(Boolean);
        const renters = renterIds.length ? await Client.find({ _id: { $in: renterIds } }, { name: 1 }).lean() : [];
        return NextResponse.json({
            equipment: equipment.map((item) => ({ ...item, status: effectiveEquipmentStatus(item, today) })),
            owners, renters,
            ...(paginated ? { hasMore, nextSkip: skip + equipment.length, counts } : {}),
        });
    } catch (error) {
        console.error("Error loading equipment:", error);
        return NextResponse.json({ error: "No se pudieron cargar los equipos." }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const access = await holdingAccess();
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
        const body = await req.json();
        const textFields = ["status"];
        const dates = ["manufacturedAt", "lastCertifiedAt", "calibrationExpiresAt", "rentedAt"];
        const prices = ["price", "priceWithVat"];
        const optionalTextFields = ["certificateName", "certificateReference", "location", "worksite"];
        const indicators = ["certificateIndicator", "calibrationIndicator", "expiryIndicator"];
        if (!textFields.every((field) => typeof body[field] === "string" && body[field].trim()) ||
            !["brand", "model"].every((field) => body[field] == null || typeof body[field] === "string") ||
            !(body.serialNumber == null || typeof body.serialNumber === "string") ||
            !dates.every((field) => !body[field] || (typeof body[field] === "string" && !Number.isNaN(Date.parse(body[field])))) ||
            !prices.every((field) => body[field] === undefined || body[field] === null || (typeof body[field] === "number" && Number.isFinite(body[field]) && body[field] >= 0)) ||
            !optionalTextFields.every((field) => body[field] === undefined || (typeof body[field] === "string" && body[field].length <= 500)) ||
            !indicators.every((field) => body[field] === undefined || ["", "SIN_CALIBRACION", "NO_APLICA"].includes(body[field])) ||
            !(body.subleaseIndicator === undefined || ["", "NO_APLICA"].includes(body.subleaseIndicator)) ||
            !(body.subleased === undefined || body.subleased === null || typeof body.subleased === "boolean") ||
            typeof body.certificateUrl !== "string" ||
            (body.certificateUrl && !/^https?:\/\//i.test(body.certificateUrl)) ||
            !Array.isArray(body.ownerIds) || !body.ownerIds.length ||
            !body.ownerIds.every((id) => mongoose.isValidObjectId(id) && access.enterpriseIds.includes(id)) ||
            (body.id && !mongoose.isValidObjectId(body.id))) {
            return NextResponse.json({ error: "Revisa los datos y las empresas dueñas del equipo." }, { status: 400 });
        }
        const fields = {
            ...Object.fromEntries(textFields.map((field) => [field, body[field].trim()])),
            ...(!["ARRENDADO", "VENCIDO"].includes(body.status.trim().toUpperCase()) ? { rentedWithoutClient: false } : {}),
            brand: (body.brand ?? "").trim(),
            model: (body.model ?? "").trim(),
            serialNumber: (body.serialNumber ?? "").trim(),
            ...Object.fromEntries(dates.filter((field) => body[field] !== undefined).map((field) => [field, body[field] || null])),
            ...Object.fromEntries(prices.filter((field) => body[field] !== undefined).map((field) => [field, body[field]])),
            ...Object.fromEntries(optionalTextFields.filter((field) => body[field] !== undefined).map((field) => [field, body[field].trim()])),
            ...Object.fromEntries(indicators.filter((field) => body[field] !== undefined).map((field) => [field, body[field]])),
            ...(body.subleased !== undefined ? { subleased: body.subleased } : {}),
            ...(body.subleaseIndicator !== undefined ? { subleaseIndicator: body.subleaseIndicator } : {}),
            certificateUrl: body.certificateUrl.trim(),
            ownerIds: Array.from(new Set(body.ownerIds)),
        };
        let equipment;
        if (body.id) {
            equipment = await Equipment.findOneAndUpdate(
                { _id: body.id, ownerIds: { $in: access.enterpriseIds, $not: { $elemMatch: { $nin: access.enterpriseIds.map((id) => new mongoose.Types.ObjectId(id)) } } } },
                { $set: fields }, { new: true, runValidators: true }
            );
            if (!equipment) return NextResponse.json({ error: "No puedes modificar este equipo." }, { status: 403 });
        } else {
            equipment = await Equipment.create(fields);
        }
        return NextResponse.json({ equipment });
    } catch (error) {
        console.error("Error saving equipment:", error);
        return NextResponse.json({ error: "No se pudo guardar el equipo." }, { status: 500 });
    }
}
