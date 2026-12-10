import { randomBytes } from "crypto";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { auth } from "@/app/utils/auth";

const MAX_BYTES = 2 * 1024 * 1024;
const SIGNATURES = {
    png: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    jpg: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    gif: (b) => b.length > 6 && ["GIF87a", "GIF89a"].includes(b.subarray(0, 6).toString("latin1")),
    webp: (b) => b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
};
const MIME_EXTENSIONS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
};

export async function POST(request) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        const form = await request.formData();
        const file = form.get("file");
        if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
            return NextResponse.json({ error: "Selecciona una imagen." }, { status: 400 });
        }
        const extension = MIME_EXTENSIONS[file.type];
        if (!extension) {
            return NextResponse.json({ error: "Formato no permitido. Usa PNG, JPG, WebP o GIF." }, { status: 400 });
        }
        if (file.size > MAX_BYTES) {
            return NextResponse.json({ error: "La imagen supera los 2 MB." }, { status: 400 });
        }
        const buffer = Buffer.from(await file.arrayBuffer());
        if (!SIGNATURES[extension](buffer)) {
            return NextResponse.json({ error: "El archivo no es una imagen válida." }, { status: 400 });
        }

        const directory = path.join(process.cwd(), "public", "clientes");
        await mkdir(directory, { recursive: true });
        const fileName = `logo-${Date.now()}-${randomBytes(4).toString("hex")}.${extension}`;
        await writeFile(path.join(directory, fileName), buffer);
        return NextResponse.json({ path: `./clientes/${fileName}` }, { status: 201 });
    } catch (error) {
        console.error("Error uploading client logo:", error);
        return NextResponse.json({ error: "No se pudo subir la imagen." }, { status: 500 });
    }
}
