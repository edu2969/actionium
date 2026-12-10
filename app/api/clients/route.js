import { connectMongoDB } from "@/lib/mongodb";
import Client from "@/models/client";
import Holding from "@/models/holdings";
import { auth } from "@/app/utils/auth";
import { USER_ROLE } from "@/app/utils/constants";
import { NextResponse } from "next/server";

export async function GET(request) {
    try {
        console.log("getAll Clients...");
        await connectMongoDB();
        const includeArchived =
            new URL(request.url).searchParams.get("archived") === "true";
        const clients = await Client.find({}).lean();
        return NextResponse.json({ clients: clients
            .filter(c => includeArchived || (c.preferences?.archived ?? c.archived) !== true)
            .map(c => {
            return {
                id: c._id.valueOf(),
                name: c.name,
                email: c.email,
                imgLogo: c.imgLogo,
                archived: (c.preferences?.archived ?? c.archived) === true,
            }
        }) });
    } catch (error) {
        console.error("Error fetching clients:", error);
        return NextResponse.json(
            { error: "Could not fetch clients." },
            { status: 500 }
        );
    }
}

export async function POST(req) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        await connectMongoDB();
        const params = await req.json();
        const res = await Client.create(params);
        if (session.user.role === USER_ROLE.holding) {
            try {
                await Holding.updateOne(
                    { userId: session.user.id },
                    { $addToSet: { enterpriseIds: res._id } },
                    { upsert: true, runValidators: true }
                );
            } catch (error) {
                console.error("Error linking client to holding:", error);
                try {
                    await Client.deleteOne({ _id: res._id });
                } catch (cleanupError) {
                    console.error("Error removing unlinked client:", cleanupError);
                    return NextResponse.json(
                        { error: "No se pudo vincular el cliente ni revertir su creación. Contacta al administrador antes de reintentar." },
                        { status: 500 }
                    );
                }
                throw error;
            }
        }
        return NextResponse.json({            
            clientId: res._id.valueOf()
        });
    } catch (error) {
        console.error("Error creating client:", error);
        return NextResponse.json(
            { error: "No se pudo guardar el cliente." },
            { status: 500 }
        );
    }
}