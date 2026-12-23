import { randomBytes } from "crypto";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import path from "path";
import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { auth } from "@/app/utils/auth";
import { USER_ROLE } from "@/app/utils/constants";
import { connectMongoDB } from "@/lib/mongodb";
import Client from "@/models/client";
import Contract from "@/models/contract";
import Holding from "@/models/holdings";
import User from "@/models/user";

const DOCUMENT_FIELDS = {
    "purchase-order": { url: "purchaseOrderUrl", name: "purchaseOrderName" },
    "dispatch-guide": { url: "dispatchGuideUrl", name: "dispatchGuideName" },
};
const MAX_BYTES = 10 * 1024 * 1024;
const FILE_TYPES = {
    "application/pdf": { extension: "pdf", valid: (b) => b.subarray(0, 5).toString("ascii") === "%PDF-" },
    "image/png": { extension: "png", valid: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
    "image/jpeg": { extension: "jpg", valid: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
};

function safeFileName(name) {
    if (typeof name !== "string") return "";
    const base = name.split(/[\\/]/).pop();
    const cleaned = Array.from(base.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim())
        .slice(0, 255).join("");
    return Buffer.from(cleaned, "utf8").toString("utf8");
}

async function getAccess(params) {
    const session = await auth();
    if (!session?.user?.id) return { error: "Debes iniciar sesión.", status: 401 };
    const { id, kind } = await params;
    if (!mongoose.isValidObjectId(id) || !Object.hasOwn(DOCUMENT_FIELDS, kind)) {
        return { error: "Documento inválido.", status: 400 };
    }
    await connectMongoDB();
    const contract = await Contract.findById(id).lean();
    if (!contract) return { error: "Contrato no encontrado.", status: 404 };
    if (session.user.role === USER_ROLE.holding) {
        const vendor = !contract.providerEnterpriseId && contract.vendorId && await User.findById(contract.vendorId, { clientId: 1 }).lean();
        const enterpriseId = contract.providerEnterpriseId || vendor?.clientId;
        if (!enterpriseId || !await Holding.exists({ userId: session.user.id, enterpriseIds: enterpriseId })) {
            return { error: "No tienes acceso a este contrato.", status: 403 };
        }
    } else if (!await Client.exists({ _id: contract.clientId, name: { $ne: "yGa" } })) {
        return { error: "No tienes acceso a este contrato.", status: 403 };
    }
    return { contract, id, fields: DOCUMENT_FIELDS[kind] };
}

export async function GET(_request, { params }) {
    try {
        const access = await getAccess(params);
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
        const url = access.contract[access.fields.url];
        if (typeof url !== "string" || !/^\/uploads\/contract-[a-f0-9]{32}\.(pdf|png|jpg)$/.test(url)) {
            return NextResponse.json({ error: "Documento no encontrado." }, { status: 404 });
        }
        const file = await readFile(path.join(process.cwd(), "public", "uploads", path.basename(url)));
        const originalName = safeFileName(access.contract[access.fields.name]);
        const encodedName = encodeURIComponent(originalName).replace(/['()*]/g, (char) =>
            `%${char.charCodeAt(0).toString(16).toUpperCase()}`
        );
        return new Response(file, {
            headers: {
                "Content-Type": "application/octet-stream",
                "Content-Disposition": `attachment; filename="${path.basename(url)}"${encodedName ? `; filename*=UTF-8''${encodedName}` : ""}`,
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        });
    } catch (error) {
        console.error("Error reading contract document:", error);
        return NextResponse.json({ error: "No se pudo descargar el documento." }, { status: 500 });
    }
}

export async function POST(request, { params }) {
    let filePath;
    let saved = false;
    try {
        const access = await getAccess(params);
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
        if (!["ARRIENDO", "VENTA"].includes(access.contract.contractType)) {
            return NextResponse.json({ error: "Los documentos corresponden a contratos de arriendo o venta." }, { status: 400 });
        }
        const form = await request.formData();
        const file = form.get("file");
        if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
            return NextResponse.json({ error: "Selecciona un documento." }, { status: 400 });
        }
        const originalName = safeFileName(file.name);
        if (!originalName) {
            return NextResponse.json({ error: "El archivo debe tener un nombre válido." }, { status: 400 });
        }
        const type = Object.hasOwn(FILE_TYPES, file.type) ? FILE_TYPES[file.type] : undefined;
        if (!type || file.size === 0 || file.size > MAX_BYTES) {
            return NextResponse.json({ error: "Usa un PDF, PNG o JPG de hasta 10 MB." }, { status: 400 });
        }
        const buffer = Buffer.from(await file.arrayBuffer());
        if (!type.valid(buffer)) {
            return NextResponse.json({ error: "El archivo no coincide con su formato." }, { status: 400 });
        }
        const directory = path.join(process.cwd(), "public", "uploads");
        await mkdir(directory, { recursive: true });
        const filename = `contract-${randomBytes(16).toString("hex")}.${type.extension}`;
        const destination = path.join(directory, filename);
        await writeFile(destination, buffer, { flag: "wx" });
        filePath = destination;
        const url = `/uploads/${filename}`;
        const contract = await Contract.findOneAndUpdate(
            { _id: access.id, contractType: { $in: ["ARRIENDO", "VENTA"] } },
            { $set: { [access.fields.url]: url, [access.fields.name]: originalName } },
            { new: true, runValidators: true }
        );
        if (!contract) {
            return NextResponse.json({ error: "El contrato cambió o ya no existe." }, { status: 409 });
        }
        saved = true;
        return NextResponse.json({ url, fileName: originalName }, { status: 201 });
    } catch (error) {
        console.error("Error uploading contract document:", error);
        return NextResponse.json({ error: "No se pudo subir el documento." }, { status: 500 });
    } finally {
        if (filePath && !saved) {
            try {
                await unlink(filePath);
            } catch (error) {
                if (error.code !== "ENOENT") console.error("Error removing failed contract upload:", error);
            }
        }
    }
}
