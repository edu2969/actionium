import { NextResponse } from "next/server";
import { auth } from "@/app/utils/auth";
import { connectMongoDB } from "@/lib/mongodb";
import Client from "@/models/client";

const MAX_RESULTS = 10;

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Permite buscar un RUT sin importar puntos, guion o espacios.
function looseIdentificationPattern(query) {
    const compact = query.replace(/[\s.\-]/g, "");
    if (compact.length < 2) return null;
    return compact.split("").map(escapeRegex).join("[\\s.\\-]*");
}

export async function GET(request) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        const query = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 100);
        if (query.length < 2) {
            return NextResponse.json({ clients: [] });
        }
        await connectMongoDB();
        const conditions = [
            { name: { $regex: escapeRegex(query), $options: "i" } },
            { completeName: { $regex: escapeRegex(query), $options: "i" } },
            { identificationId: { $regex: escapeRegex(query), $options: "i" } },
        ];
        const loose = looseIdentificationPattern(query);
        if (loose) conditions.push({ identificationId: { $regex: loose, $options: "i" } });

        const clients = await Client.find(
            { $or: conditions, "preferences.archived": { $ne: true }, archived: { $ne: true } },
            { name: 1, completeName: 1, identificationId: 1, imgLogo: 1 }
        ).sort({ name: 1 }).limit(MAX_RESULTS).lean();

        return NextResponse.json({
            clients: clients.map((client) => ({
                id: client._id.toString(),
                name: client.name,
                completeName: client.completeName ?? "",
                identificationId: client.identificationId ?? "",
                imgLogo: client.imgLogo ?? "",
            })),
        });
    } catch (error) {
        console.error("Error searching clients:", error);
        return NextResponse.json({ error: "No se pudo buscar clientes." }, { status: 500 });
    }
}
