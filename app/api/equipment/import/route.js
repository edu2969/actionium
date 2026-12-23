import mongoose from "mongoose";
import { z } from "zod";
import { NextResponse } from "next/server";
import { holdingAccess } from "@/lib/holdingAccess";
import Client from "@/models/client";
import Equipment from "@/models/equipment";
import { effectiveEquipmentStatus, equipmentToday } from "@/lib/equipmentStatus";
import { normalizeEquipmentSerial } from "@/lib/equipmentSerial";

const PROVIDERS = {
    1: { id: "6b1acc8ea50a44873b629c03", names: ["NEXXUS", "NEXXUSINGENIERIA"] },
    2: { id: "6717e7be5a05511206f75d5c", names: ["JPELECTRIC"] },
};
const normalize = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(/[^A-Z0-9]/g, "");
const inputText = z.string().trim().max(500);
const optionalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}).nullable();
const indicator = z.enum(["SIN_CALIBRACION", "NO_APLICA"]).nullable().default(null);
const inputRow = z.object({
    sheet: z.number().int().min(1).max(3),
    row: z.number().int().min(1).max(5001),
    brand: inputText.nullish().transform((value) => value ?? ""),
    model: inputText.nullish().transform((value) => value ?? ""),
    serialNumber: inputText.nullish().transform((value) => value ?? ""),
    provider: inputText, client: inputText, certificateUrl: inputText,
    location: inputText.default(""), worksite: inputText.default(""),
    certificateName: inputText.default(""), certificateReference: inputText.default(""),
    certificateIndicator: indicator, calibrationIndicator: indicator, expiryIndicator: indicator,
    certifiedAt: optionalDate, expiresAt: optionalDate,
    rentedAt: optionalDate.default(null),
    price: z.number().finite().nonnegative().nullish().transform((value) => value ?? 0),
    priceWithVat: z.number().finite().nonnegative().nullish().transform((value) => value ?? 0),
    subleased: z.boolean().nullable(),
    subleaseIndicator: z.enum(["NO_APLICA"]).nullable().default(null),
}).strict();
const input = z.object({
    storageOwnerId: z.string().refine((value) => mongoose.isValidObjectId(value)),
    rows: z.array(z.object({
        sheet: z.number().int().min(1).max(3),
        row: z.number().int().min(1).max(5001),
    }).passthrough()).min(1).max(25),
}).strict();

function rowError(message) {
    const error = new Error(message);
    error.isRowError = true;
    return error;
}

function providerId(row, owners, storageOwnerId) {
    if (row.sheet < 3) {
        const provider = PROVIDERS[row.sheet];
        if (!row.provider || !provider.names.includes(normalize(row.provider))) {
            throw rowError("EMPRESA no coincide con la empresa de esta hoja.");
        }
        return provider.id;
    }
    if (!row.provider) return storageOwnerId;
    const matches = owners.filter((owner) => {
        const id = owner._id.toString();
        const aliases = Object.values(PROVIDERS).find((provider) => provider.id === id)?.names ?? [];
        return normalize(owner.name) === normalize(row.provider) || aliases.includes(normalize(row.provider));
    });
    if (matches.length !== 1) throw rowError("EMPRESA no identifica una única empresa del holding.");
    return matches[0]._id.toString();
}

export async function POST(req) {
    try {
        const access = await holdingAccess();
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
        const raw = await req.text();
        if (raw.length > 200000) return NextResponse.json({ error: "El lote es demasiado grande." }, { status: 413 });
        let body;
        try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "Datos de importación inválidos." }, { status: 400 }); }
        const parsed = input.safeParse(body);
        if (!parsed.success) return NextResponse.json({ error: "Los datos del lote son inválidos." }, { status: 400 });
        const { rows, storageOwnerId } = parsed.data;
        if (!access.enterpriseIds.includes(storageOwnerId)) {
            return NextResponse.json({ error: "La empresa dueña de bodega no pertenece al holding." }, { status: 403 });
        }
        const owners = await Client.find({ _id: { $in: access.enterpriseIds } }, { name: 1 }).lean();
        if (!owners.some((owner) => owner._id.toString() === storageOwnerId)) {
            return NextResponse.json({ error: "La empresa dueña de bodega no existe." }, { status: 400 });
        }
        const today = equipmentToday();
        const results = [];
        const serials = new Set();
        for (const candidate of rows) {
            let session;
            try {
                const checked = inputRow.safeParse(candidate);
                if (!checked.success) throw rowError("Revisa los datos obligatorios y los valores de la fila.");
                const row = checked.data;
                const serialNumber = normalizeEquipmentSerial(row.serialNumber);
                const serial = serialNumber.toLocaleUpperCase();
                if (serial && serials.has(serial)) throw rowError("Número de serie duplicado en el lote.");
                if (serial) serials.add(serial);
                const ownerId = providerId(row, owners, storageOwnerId);
                if (!access.enterpriseIds.includes(ownerId) || !owners.some((owner) => owner._id.toString() === ownerId)) {
                    throw rowError("La empresa proveedora no pertenece al holding.");
                }
                const calibration = normalize(row.client) === "CALIBRACION";
                const lost = normalize(row.client) === "EXTRAVIADO";
                if ((row.certifiedAt && row.calibrationIndicator) || (row.expiresAt && row.expiryIndicator)) {
                    throw rowError("Una fecha de calibración no puede tener también S/C o N/A.");
                }
                if (row.subleaseIndicator && row.subleased !== null) {
                    throw rowError("Subarriendo no puede ser sí/no y N/A a la vez.");
                }
                if (row.certificateUrl) {
                    let url;
                    try { url = new URL(row.certificateUrl); } catch { throw rowError("ARCHIVO no contiene una URL válida."); }
                    if (!["http:", "https:"].includes(url.protocol)) throw rowError("ARCHIVO debe ser una URL HTTP o HTTPS.");
                }
                session = await mongoose.startSession();
                await session.withTransaction(async () => {
                    if (serialNumber) {
                        const escaped = serialNumber.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                        const matches = await Equipment.find({
                            serialNumber: { $regex: `^${escaped}$`, $options: "i" },
                            ownerIds: { $in: access.enterpriseIds },
                        }).limit(1).session(session);
                        if (matches.length) throw rowError("Número de serie ya registrado; se omite el equipo.");
                    }
                    let renterId = null;
                    if (row.client && !calibration && !lost) {
                        const clients = await Client.find({ name: row.client }).collation({ locale: "es", strength: 1 }).limit(2).session(session);
                        if (clients.length > 1) throw rowError("Existe más de un cliente con ese nombre.");
                        const client = clients[0] ?? (await Client.create([{ name: row.client }], { session }))[0];
                        renterId = client._id;
                    }
                    const expiresAt = row.expiresAt ? new Date(`${row.expiresAt}T00:00:00Z`) : null;
                    const expiryIndicator = row.expiresAt ? "" : row.expiryIndicator ?? "";
                    const rentedWithoutClient = row.sheet < 3 && !row.client;
                    const status = effectiveEquipmentStatus({
                        status: lost ? "EXTRAVIADO" : calibration ? "CALIBRACION" : renterId || rentedWithoutClient ? "ARRENDADO" : "DISPONIBLE",
                        calibrationExpiresAt: expiresAt, expiryIndicator, renterId, rentedWithoutClient,
                    }, today);
                    const fields = {
                        brand: row.brand, model: row.model, serialNumber,
                        status, renterId, rentedWithoutClient,
                        ownerIds: [ownerId],
                        ...(row.certificateUrl ? { certificateUrl: row.certificateUrl } : {}),
                        ...(row.certificateName ? { certificateName: row.certificateName } : {}),
                        ...(row.certificateReference ? { certificateReference: row.certificateReference } : {}),
                        ...(row.certificateIndicator !== null ? { certificateIndicator: row.certificateIndicator } :
                            row.certificateUrl || row.certificateName || row.certificateReference ? { certificateIndicator: "" } : {}),
                        ...(row.calibrationIndicator !== null ? { calibrationIndicator: row.calibrationIndicator } : row.certifiedAt ? { calibrationIndicator: "" } : {}),
                        ...(row.expiryIndicator !== null ? { expiryIndicator: row.expiryIndicator } : row.expiresAt ? { expiryIndicator: "" } : {}),
                        ...(row.certifiedAt ? { lastCertifiedAt: new Date(`${row.certifiedAt}T00:00:00Z`) } : {}),
                        ...(row.expiresAt ? { calibrationExpiresAt: new Date(`${row.expiresAt}T00:00:00Z`) } : {}),
                        ...(row.rentedAt ? { rentedAt: new Date(`${row.rentedAt}T00:00:00Z`) } : {}),
                        ...(row.location ? { location: row.location } : {}),
                        ...(row.worksite ? { worksite: row.worksite } : {}),
                        price: row.price ?? 0,
                        priceWithVat: row.priceWithVat ?? 0,
                        ...(row.subleased !== null ? { subleased: row.subleased } : {}),
                        ...(row.subleaseIndicator !== null ? { subleaseIndicator: row.subleaseIndicator } : row.subleased !== null ? { subleaseIndicator: "" } : {}),
                    };
                    await Equipment.create([fields], { session });
                });
                results.push({ sheet: candidate.sheet, row: candidate.row, action: "creado" });
            } catch (error) {
                if (!error.isRowError) console.error("Error importing equipment row:", error);
                results.push({ sheet: candidate.sheet, row: candidate.row, message: error.isRowError ? error.message : "No se pudo guardar la fila." });
            } finally {
                if (session) await session.endSession();
            }
        }
        return NextResponse.json({ results });
    } catch (error) {
        console.error("Error importing equipment:", error);
        return NextResponse.json({ error: "No se pudo procesar la importación." }, { status: 500 });
    }
}
